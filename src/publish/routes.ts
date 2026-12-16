import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Logger } from 'pino';
import type { Config } from '../config.js';
import { deleteBook, referencedFiles, replaceBook } from '../storage/books.js';
import type { FileStore } from '../storage/files.js';
import { Mutex } from './lock.js';
import { ManifestSchema, packageSha256 } from './manifest.js';
import { RateLimit } from './rate-limit.js';
import { fileKind } from './validate-files.js';

export interface PublishDeps {
  config: Config;
  db: DatabaseSync;
  files: FileStore;
  log: Logger;
  now(): Date;
}

export const MAX_BODY_BYTES = 32 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIELDS = ['epub', 'pdf', 'cover'] as const;

type Issue = { path: PropertyKey[]; message: string };
type Env = { Variables: { editionId: string } };

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function remoteAddress(c: Context): string | null {
  const incoming = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming;
  return c.req.header('cf-connecting-ip') ?? incoming?.socket?.remoteAddress ?? null;
}

function rateLimited(c: Context, window: RateLimit) {
  c.header('Retry-After', String(window.retryAfterSeconds()));
  return c.json({ error: 'rate_limited' }, 429);
}

function manifestError(c: Context, issues: Issue[]) {
  return c.json({ error: 'manifest', issues }, 400);
}

export function registerPublishRoutes(app: Hono, deps: PublishDeps): void {
  // Two windows, so a stranger with a bad token cannot lock the publisher out.
  const failedAuth = new RateLimit(10, 60_000, deps.now);
  const authenticated = new RateLimit(10, 60_000, deps.now);
  const mutex = new Mutex();
  const expected = digest(`Bearer ${deps.config.publishToken}`);
  const baseUrl = deps.config.publicBaseUrl.replace(/\/+$/, '');

  // Removing unreferenced files is housekeeping: after a commit its failure is logged,
  // not returned, and it never replaces an earlier error (the next gc retries).
  const collectGarbage = async (): Promise<void> => {
    try {
      await deps.files.gc(referencedFiles(deps.db));
    } catch (err) {
      deps.log.error({ event: 'gc_failed', error: err instanceof Error ? err.message : String(err) });
    }
  };

  // Token (constant time) → the window for its outcome → edition_id, before any byte
  // of the body is read.
  const guard: MiddlewareHandler<Env> = async (c, next) => {
    const given = digest(c.req.header('authorization') ?? '');
    if (!timingSafeEqual(given, expected)) {
      deps.log.warn({ event: 'publish_auth_failed', ip: remoteAddress(c) });
      if (!failedAuth.hit()) return rateLimited(c, failedAuth);
      return c.json({ error: 'unauthorized' }, 401);
    }
    if (!authenticated.hit()) return rateLimited(c, authenticated);
    const id = c.req.param('id')?.toLowerCase() ?? '';
    if (!UUID.test(id)) return c.json({ error: 'edition_id' }, 400);
    c.set('editionId', id);
    return next();
  };

  // Counts the stream, not only Content-Length, and stops reading past the limit.
  const limitBody = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'too_large' }, 413),
  });

  app.put('/api/books/:id', guard, limitBody, async (c) => {
    const id = c.get('editionId');

    let form: FormData;
    try {
      form = await c.req.raw.formData();
    } catch {
      return manifestError(c, [{ path: [], message: 'body is not multipart/form-data' }]);
    }

    const part = form.get('manifest');
    if (part === null) return manifestError(c, [{ path: [], message: 'manifest part is missing' }]);
    const manifestBytes = typeof part === 'string' ? new TextEncoder().encode(part) : new Uint8Array(await part.arrayBuffer());
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    } catch {
      return manifestError(c, [{ path: [], message: 'manifest is not valid JSON' }]);
    }
    const parsed = ManifestSchema.safeParse(json);
    if (!parsed.success) {
      return manifestError(c, parsed.error.issues.map((i) => ({ path: i.path, message: i.message })));
    }
    const manifest = parsed.data;

    const bytes: Record<(typeof FIELDS)[number], Uint8Array> = { epub: new Uint8Array(), pdf: new Uint8Array(), cover: new Uint8Array() };
    for (const field of FIELDS) {
      const file = form.get(field);
      if (file === null || typeof file === 'string') return c.json({ error: 'file', field }, 422);
      const b = new Uint8Array(await file.arrayBuffer());
      const ref = manifest.files[field];
      if (b.length !== ref.size || sha256Hex(b) !== ref.sha256) return c.json({ error: 'file', field }, 422);
      bytes[field] = b;
    }
    const coverKind = fileKind(bytes.cover);
    if (fileKind(bytes.epub) !== 'epub') return c.json({ error: 'file', field: 'epub' }, 422);
    if (fileKind(bytes.pdf) !== 'pdf') return c.json({ error: 'file', field: 'pdf' }, 422);
    if (coverKind !== 'png' && coverKind !== 'jpg') return c.json({ error: 'file', field: 'cover' }, 422);

    const packageSha = packageSha256(manifestBytes);
    const url = `${baseUrl}/books/${id}`;
    const result = await mutex.run(async () => {
      const existing = deps.db.prepare('select package_sha256, updated_at from books where edition_id = ?').get(id);
      if (existing && existing.package_sha256 === packageSha) {
        return { status: 200 as const, updatedAt: String(existing.updated_at) };
      }
      try {
        await deps.files.put(bytes.epub, manifest.files.epub.sha256, 'epub');
        await deps.files.put(bytes.pdf, manifest.files.pdf.sha256, 'pdf');
        await deps.files.put(bytes.cover, manifest.files.cover.sha256, coverKind);
        const { updatedAt } = replaceBook(deps.db, id, manifest, packageSha, coverKind, deps.now());
        return { status: existing ? (200 as const) : (201 as const), updatedAt };
      } finally {
        // After the commit (or a failure), still under the lock: drop files nobody references.
        await collectGarbage();
      }
    });
    return c.json({ url, updated_at: result.updatedAt, package_sha256: packageSha }, result.status);
  });

  app.delete('/api/books/:id', guard, async (c) => {
    const id = c.get('editionId');
    const removed = await mutex.run(async () => {
      const found = deleteBook(deps.db, id);
      await collectGarbage();
      return found;
    });
    return removed ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
  });
}
