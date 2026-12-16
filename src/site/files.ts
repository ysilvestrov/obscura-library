import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { Context, Hono } from 'hono';
import type { FileExt, FileStore } from '../storage/files.js';
import { requireAge } from './age-gate.js';
import { renderNotFound } from './pages.js';
import { fileOwner, getBook, hasCover } from './queries.js';

const TYPES: Record<FileExt, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
};

// Names are matched whole before anything else, so FileStore.path only ever sees a valid sha
// and extension; anything else (upper-case hex, other extensions, "..") is a 404.
const COVER_NAME = /^([a-f0-9]{64})\.(jpg|png)$/;
const FILE_NAME = /^([a-f0-9]{64})\.(epub|pdf)$/;

const PUBLIC_CACHE = 'public, max-age=86400';
const GATED_CACHE = 'private, no-store';

/**
 * `attachment` with the book title as the file name: an ASCII fallback in `filename` (anything
 * outside printable ASCII, `"` and `\` become `_`, runs of `_` collapse) and the exact title
 * in `filename*` (RFC 5987: UTF-8, percent-encoded, `'()*` included).
 */
export function contentDisposition(title: string, ext: 'epub' | 'pdf'): string {
  const ascii = title.replace(/[^\x20-\x7e]|["\\]/g, '_').replace(/_+/g, '_');
  const encoded = encodeURIComponent(title).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}.${ext}"; filename*=UTF-8''${encoded}.${ext}`;
}

// Streams the file from disk instead of reading it into memory. Hono answers HEAD by running
// the GET handler and dropping the body, so HEAD opens no stream: a dropped one would keep its
// file open.
async function sendFile(c: Context, file: string, ext: FileExt, headers: Record<string, string>): Promise<Response> {
  const { size } = await stat(file);
  const init = {
    status: 200,
    headers: { 'Content-Type': TYPES[ext], 'Content-Length': String(size), ...headers },
  };
  if (c.req.method === 'HEAD') return new Response(null, init);
  const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
  return new Response(body as unknown as ConstructorParameters<typeof Response>[0], init);
}

export function registerFiles(app: Hono, db: DatabaseSync, files: FileStore): void {
  // Covers are open to everyone, for every rating, but only covers some book has.
  app.get('/covers/:name', async (c) => {
    const m = COVER_NAME.exec(c.req.param('name'));
    if (m === null) return renderNotFound(c);
    const [, sha = '', ext = ''] = m;
    const coverExt = ext as 'jpg' | 'png';
    if (!hasCover(db, sha, coverExt)) return renderNotFound(c);
    return sendFile(c, files.path(sha, coverExt), coverExt, { 'Cache-Control': PUBLIC_CACHE });
  });

  // EPUB and PDF of 0+ books only; a file that only a 16+ or 18+ book has is 404 here, even
  // when it is on disk. Named after the earliest 0+ book that has it.
  app.get('/files/:name', async (c) => {
    const m = FILE_NAME.exec(c.req.param('name'));
    if (m === null) return renderNotFound(c);
    const [, sha = '', ext = ''] = m;
    const kind = ext as 'epub' | 'pdf';
    const owner = fileOwner(db, sha, kind);
    if (owner === null) return renderNotFound(c);
    return sendFile(c, files.path(sha, kind), kind, {
      'Cache-Control': PUBLIC_CACHE,
      'Content-Disposition': contentDisposition(owner.title, kind),
    });
  });

  // A 0+ book goes to its public /files/ URL; a 16+ or 18+ book is served here, behind the
  // age gate, and never cached.
  app.get('/books/:id/download/:fmt', async (c) => {
    const fmt = c.req.param('fmt');
    if (fmt !== 'epub' && fmt !== 'pdf') return renderNotFound(c);
    const book = getBook(db, c.req.param('id'));
    if (book === null) return renderNotFound(c);
    const sha = book[fmt].sha;
    if (book.ageRating === '0+') return c.redirect(`/files/${sha}.${fmt}`, 302);
    const gate = requireAge(c, book.ageRating);
    if (gate !== null) return gate;
    return sendFile(c, files.path(sha, fmt), fmt, {
      'Cache-Control': GATED_CACHE,
      'Content-Disposition': contentDisposition(book.title, fmt),
    });
  });
}
