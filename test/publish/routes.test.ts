import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { referencedFiles } from '../../src/storage/books.js';
import { openDb } from '../../src/storage/db.js';
import { FileStore } from '../../src/storage/files.js';
import type { Manifest } from '../../src/storage/manifest-types.js';
import { REPO_PUBLIC } from '../site/app.js';
import { makeManifest } from '../fixtures/manifest.js';

const TOKEN = 'ab'.repeat(32);
const ID = '0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e';
const T1 = new Date('2026-12-01T10:00:00.000Z');
const MiB = 1024 * 1024;

const read = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
const EPUB = read('min.epub');
const PDF = read('min.pdf');
const PNG = read('cover.png');
const JPG = read('cover.jpg');
const GIF = new Uint8Array(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'));

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const ref = (b: Uint8Array) => ({ sha256: sha(b), size: b.length });

interface Pkg {
  manifest?: unknown;
  epub?: Uint8Array;
  pdf?: Uint8Array;
  cover?: Uint8Array;
  overrides?: Partial<Manifest>;
}

/** A manifest describing the given files, plus overrides. */
function manifestFor(p: Pkg): Manifest {
  return makeManifest({
    files: { epub: ref(p.epub ?? EPUB), pdf: ref(p.pdf ?? PDF), cover: ref(p.cover ?? PNG) },
    ...p.overrides,
  });
}

/** Multipart package; the manifest is sent as a JSON file part, byte for byte. */
function pkg(p: Pkg = {}): { form: FormData; manifestBytes: Uint8Array } {
  const manifestBytes = new TextEncoder().encode(JSON.stringify(p.manifest ?? manifestFor(p)));
  const form = new FormData();
  form.append('manifest', new Blob([manifestBytes], { type: 'application/json' }), 'manifest.json');
  form.append('epub', new Blob([p.epub ?? EPUB]), 'book.epub');
  form.append('pdf', new Blob([p.pdf ?? PDF]), 'book.pdf');
  form.append('cover', new Blob([p.cover ?? PNG]), 'cover');
  return { form, manifestBytes };
}

let dir: string;
let filesDir: string;
let db: DatabaseSync;
let files: FileStore;
let lines: string[];
let clock: number;
let app: Hono;
let build: (store: FileStore) => Hono;

/** A store whose gc always fails, as a full or read-only disk would make it. */
class FailingGcStore extends FileStore {
  override async gc(): Promise<string[]> {
    throw new Error('gc boom');
  }
}

/** A store whose put always fails, as an unexpected disk error would make it. */
class FailingPutStore extends FileStore {
  override async put(): Promise<void> {
    throw new Error('put boom');
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-pub-'));
  filesDir = path.join(dir, 'files');
  db = openDb(path.join(dir, 'library.db'));
  files = new FileStore(filesDir);
  lines = [];
  clock = T1.getTime();
  const config = loadConfig({
    DATA_DIR: dir,
    PUBLISH_TOKEN: TOKEN,
    AGE_SECRET: 'cd'.repeat(32),
    PUBLIC_BASE_URL: 'https://obscurabooks.com',
  });
  const log = pino({ base: null, timestamp: false }, { write: (s: string) => void lines.push(s) });
  build = (store) => createApp({ config, db, files: store, log, now: () => new Date(clock), publicDir: REPO_PUBLIC });
  app = build(files);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const auth = { authorization: `Bearer ${TOKEN}` };
const put = (form: FormData, id = ID, headers: Record<string, string> = auth) =>
  app.request(`/api/books/${id}`, { method: 'PUT', body: form, headers });
const del = (id = ID, headers: Record<string, string> = auth) =>
  app.request(`/api/books/${id}`, { method: 'DELETE', headers });
const rows = (sql: string, ...params: string[]) => db.prepare(sql).all(...params).map((r) => ({ ...r }));
const onDisk = () => fs.readdirSync(filesDir).sort();
const namesOf = (p: { epub?: Uint8Array; pdf?: Uint8Array; cover?: Uint8Array; coverExt?: string }) =>
  [`${sha(p.epub ?? EPUB)}.epub`, `${sha(p.pdf ?? PDF)}.pdf`, `${sha(p.cover ?? PNG)}.${p.coverExt ?? 'png'}`].sort();

describe('PUT /api/books/:id', () => {
  it('publishes a new book: 201 with url, updated_at and package_sha256; files on disk', async () => {
    const { form, manifestBytes } = pkg();
    const res = await put(form);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      url: `https://obscurabooks.com/books/${ID}`,
      updated_at: '2026-12-01T10:00:00.000Z',
      package_sha256: sha(manifestBytes),
    });
    expect(onDisk()).toEqual(namesOf({}));
    expect(rows('select title, package_sha256, cover_ext from books')).toEqual([
      { title: 'Нічний ліс', package_sha256: sha(manifestBytes), cover_ext: 'png' },
    ]);
  });

  it('answers a repeat of the same package with 200 and the first timestamps, without writing', async () => {
    const { form, manifestBytes } = pkg();
    expect((await put(form)).status).toBe(201);
    clock += 3_600_000;
    const res = await put(pkg().form);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: `https://obscurabooks.com/books/${ID}`,
      updated_at: '2026-12-01T10:00:00.000Z',
      package_sha256: sha(manifestBytes),
    });
    expect(rows('select published_at, updated_at from books')).toEqual([
      { published_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z' },
    ]);
  });

  it('replaces a book with a changed package: 200, new updated_at, published_at kept', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    clock += 3_600_000;
    const { form, manifestBytes } = pkg({ overrides: { title: 'Новий ліс' } });
    const res = await put(form);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: `https://obscurabooks.com/books/${ID}`,
      updated_at: '2026-12-01T11:00:00.000Z',
      package_sha256: sha(manifestBytes),
    });
    expect(rows('select title, published_at, updated_at from books')).toEqual([
      { title: 'Новий ліс', published_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T11:00:00.000Z' },
    ]);
  });

  it('rejects a request without a token with 401', async () => {
    const res = await put(pkg().form, ID, {});
    expect(res.status).toBe(401);
    expect(rows('select edition_id from books')).toEqual([]);
  });

  it('rejects a token without the Bearer scheme with 401', async () => {
    expect((await put(pkg().form, ID, { authorization: TOKEN })).status).toBe(401);
  });

  it('rejects a wrong token with 401 and logs the attempt without the token', async () => {
    const wrong = 'ef'.repeat(32);
    const res = await put(pkg().form, ID, { authorization: `Bearer ${wrong}`, 'cf-connecting-ip': '203.0.113.7' });
    expect(res.status).toBe(401);
    expect(lines.length).toBe(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({ level: 40, event: 'publish_auth_failed', ip: '203.0.113.7' });
    expect(lines.join('')).not.toContain(wrong);
    expect(lines.join('')).not.toContain(TOKEN);
  });

  it('logs a null ip when neither cf-connecting-ip nor a socket is known', async () => {
    await put(pkg().form, ID, {});
    expect(JSON.parse(lines[0] ?? '')).toEqual({ level: 40, event: 'publish_auth_failed', ip: null });
  });

  it('rejects an edition_id that is not a UUID with 400', async () => {
    const res = await put(pkg().form, 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'edition_id' });
  });

  it('stores an upper-case UUID in lower case', async () => {
    const res = await put(pkg().form, ID.toUpperCase());
    expect(res.status).toBe(201);
    expect(((await res.json()) as { url: string }).url).toBe(`https://obscurabooks.com/books/${ID}`);
    expect(rows('select edition_id from books')).toEqual([{ edition_id: ID }]);
  });

  describe('body limit (Focus 1)', () => {
    // A pull stream of `total` bytes in 1 MiB chunks; `pulled` counts what the server read.
    function streamed(total: number, headers: Record<string, string> = auth) {
      const counter = { pulled: 0 };
      const chunk = new Uint8Array(MiB);
      async function* chunks() {
        for (let sent = 0; sent < total; sent += MiB) {
          const n = Math.min(MiB, total - sent);
          counter.pulled += n;
          yield chunk.subarray(0, n);
        }
      }
      const body = ReadableStream.from(chunks());
      const init = {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'multipart/form-data; boundary=x' },
        body,
        duplex: 'half',
      };
      const request = new Request(`http://localhost/api/books/${ID}`, init as RequestInit);
      return { request, counter };
    }

    it('answers 413 to 32 MiB + 1 byte without Content-Length', async () => {
      const { request } = streamed(32 * MiB + 1);
      expect(request.headers.has('content-length')).toBe(false);
      const res = await app.request(request);
      expect(res.status).toBe(413);
      expect(rows('select edition_id from books')).toEqual([]);
      expect(onDisk()).toEqual([]);
    });

    it('stops reading a longer stream at the first chunk over the limit', async () => {
      const { request, counter } = streamed(64 * MiB);
      expect((await app.request(request)).status).toBe(413);
      expect(counter.pulled).toBe(33 * MiB);
    });

    it('lets exactly 32 MiB through to the manifest check', async () => {
      const { request } = streamed(32 * MiB);
      const res = await app.request(request);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('manifest');
    });

    it('checks the token before reading the body', async () => {
      const { request, counter } = streamed(64 * MiB, {});
      expect((await app.request(request)).status).toBe(401);
      expect(counter.pulled).toBe(0);
    });
  });

  it('rejects schema 2 with 400 manifest', async () => {
    const res = await put(pkg({ manifest: { ...manifestFor({}), schema: 2 } }).form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'manifest',
      issues: [{ path: ['schema'], message: 'Invalid input: expected 1' }],
    });
  });

  it('rejects an unknown top-level key with 400 manifest', async () => {
    const res = await put(pkg({ manifest: { ...manifestFor({}), foo: 'bar' } }).form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'manifest',
      issues: [{ path: [], message: 'Unrecognized key: "foo"' }],
    });
  });

  it('rejects duplicate genre codes with 400 manifest', async () => {
    const g = { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' };
    const res = await put(pkg({ overrides: { genres: [g, g] } }).form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'manifest',
      issues: [{ path: ['genres', 1, 'code'], message: 'duplicate genre code' }],
    });
  });

  it.each([['.'], ['..']])('rejects the genre code %s with 400 manifest', async (code) => {
    const res = await put(pkg({ overrides: { genres: [{ code, label_uk: 'Ж', label_en: 'G' }] } }).form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'manifest',
      issues: [{ path: ['genres', 0, 'code'], message: 'genre code cannot be . or ..' }],
    });
  });

  it('accepts ai_share', async () => {
    const res = await put(pkg({ manifest: { ...manifestFor({}), ai_share: { model: 0.3 } } }).form);
    expect(res.status).toBe(201);
  });

  it('rejects a manifest that is not JSON with 400 manifest', async () => {
    const res = await put(textManifest('{oops'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'manifest', issues: [{ path: [], message: 'manifest is not valid JSON' }] });
  });

  it('rejects a package without a manifest with 400 manifest', async () => {
    const form = pkg().form;
    form.delete('manifest');
    const res = await put(form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'manifest', issues: [{ path: [], message: 'manifest part is missing' }] });
  });

  it('rejects a body that is not multipart with 400 manifest', async () => {
    const res = await app.request(`/api/books/${ID}`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'manifest',
      issues: [{ path: [], message: 'body is not multipart/form-data' }],
    });
  });

  it('accepts the manifest as a text field and hashes its UTF-8 bytes', async () => {
    const text = JSON.stringify(manifestFor({}));
    const res = await put(textManifest(text));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { package_sha256: string }).package_sha256).toBe(sha(text));
  });

  it('rejects an epub whose sha differs from the manifest with 422', async () => {
    const manifest = makeManifest({
      files: { epub: { sha256: 'a'.repeat(64), size: EPUB.length }, pdf: ref(PDF), cover: ref(PNG) },
    });
    const res = await put(pkg({ manifest }).form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'epub' });
  });

  it('rejects a pdf whose size differs from the manifest with 422', async () => {
    const manifest = makeManifest({
      files: { epub: ref(EPUB), pdf: { sha256: sha(PDF), size: PDF.length + 1 }, cover: ref(PNG) },
    });
    const res = await put(pkg({ manifest }).form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'pdf' });
  });

  it('rejects an epub part that is not an EPUB with 422', async () => {
    const res = await put(pkg({ epub: PDF }).form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'epub' });
  });

  it('rejects a pdf part that is not a PDF with 422', async () => {
    const res = await put(pkg({ pdf: PNG }).form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'pdf' });
  });

  it('rejects a GIF cover with 422', async () => {
    const res = await put(pkg({ cover: GIF }).form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'cover' });
  });

  it('rejects a missing cover part with 422', async () => {
    const form = pkg().form;
    form.delete('cover');
    const res = await put(form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'cover' });
  });

  it('rejects a cover sent as a text field with 422', async () => {
    const form = pkg().form;
    form.set('cover', 'not a file');
    const res = await put(form);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'file', field: 'cover' });
  });

  it('keeps the previous version whole after a failed package (Focus 4)', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    const before = { names: onDisk(), referenced: [...referencedFiles(db)].sort() };
    const manifest = makeManifest({
      title: 'Зламана',
      files: { epub: ref(EPUB), pdf: { sha256: 'b'.repeat(64), size: PDF.length }, cover: ref(JPG) },
    });
    const res = await put(pkg({ manifest, cover: JPG }).form);
    expect(res.status).toBe(422);
    expect(rows('select title from books')).toEqual([{ title: 'Нічний ліс' }]);
    expect([...referencedFiles(db)].sort()).toEqual(before.referenced);
    expect(onDisk()).toEqual(before.names);
  });

  it('serialises two concurrent publications of one book (Focus 3)', async () => {
    const one = { overrides: { title: 'Перша' } };
    const two = {
      cover: JPG,
      overrides: { title: 'Друга', parts: [{ sections: [{ title: 'Р', paragraphs: [[{ text: 'Так.' }]] }] }] },
    };
    const results = await Promise.all([put(pkg(one).form), put(pkg(two).form)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const books = rows('select title from books');
    expect(books.length).toBe(1);
    const sections = rows('select position from sections').length;
    expect([
      ['Перша', 4],
      ['Друга', 1],
    ]).toContainEqual([books[0]?.title, sections]);
    const referenced = [...referencedFiles(db)].sort();
    expect(onDisk()).toEqual(referenced);
  });

  it('rolls back and removes the new files when the database step fails after the puts (Focus 4)', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    const before = onDisk();
    db.exec(`create trigger fail_boom before insert on sections when new.title = 'boom'
             begin select raise(abort, 'boom'); end`);
    const boom = { title: 'Зламана', parts: [{ sections: [{ title: 'boom', paragraphs: [] }] }] };
    const res = await put(pkg({ cover: JPG, overrides: boom }).form);
    expect(res.status).toBe(500);
    expect(rows('select title, cover_ext from books')).toEqual([{ title: 'Нічний ліс', cover_ext: 'png' }]);
    expect(rows('select position from sections').length).toBe(4);
    expect(onDisk()).toEqual(before);
    const next = await put(pkg({ cover: JPG, overrides: { title: 'Після збою' } }).form);
    expect(next.status).toBe(200);
    expect(onDisk()).toEqual(namesOf({ cover: JPG, coverExt: 'jpg' }));
  });

  it('removes the old cover file when the cover changes', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    expect((await put(pkg({ cover: JPG }).form)).status).toBe(200);
    expect(onDisk()).toEqual(namesOf({ cover: JPG, coverExt: 'jpg' }));
  });
});

/** A package whose manifest is a plain text field. */
function textManifest(text: string): FormData {
  const form = pkg().form;
  form.set('manifest', text);
  return form;
}

describe('DELETE /api/books/:id', () => {
  it('removes a known book with 204 and its files', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    const res = await del();
    expect(res.status).toBe(204);
    expect(rows('select edition_id from books')).toEqual([]);
    expect(onDisk()).toEqual([]);
  });

  it('answers 404 for an unknown book', async () => {
    expect((await del()).status).toBe(404);
  });

  it('rejects a request without a token with 401', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    expect((await del(ID, {})).status).toBe(401);
    expect(rows('select edition_id from books')).toEqual([{ edition_id: ID }]);
  });

  it('rejects an edition_id that is not a UUID with 400', async () => {
    expect((await del('not-a-uuid')).status).toBe(400);
  });
});

describe('rate limit', () => {
  const bad = { authorization: `Bearer ${'ef'.repeat(32)}` };

  it('answers bad tokens with 401 ten times a minute, then 429; the window resets after 60 s', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await del(ID, bad)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 429]);
    expect((await put(new FormData(), ID, {})).status).toBe(429);
    clock += 59_999;
    expect((await del(ID, bad)).status).toBe(429);
    clock = T1.getTime() + 60_000;
    expect((await del(ID, bad)).status).toBe(401);
  });

  it('never blocks a valid token because of failed attempts', async () => {
    for (let i = 0; i < 11; i++) await del(ID, bad);
    expect((await put(pkg().form)).status).toBe(201);
  });

  it('answers the 11th authenticated request in a minute with 429, PUT and DELETE together', async () => {
    const statuses: number[] = [];
    statuses.push((await put(pkg().form)).status);
    for (let i = 0; i < 9; i++) statuses.push((await del('0b7e2a52-6f0e-4a8e-9d0c-000000000000')).status);
    statuses.push((await del()).status);
    expect(statuses).toEqual([201, 404, 404, 404, 404, 404, 404, 404, 404, 404, 429]);
    expect(rows('select edition_id from books')).toEqual([{ edition_id: ID }]);
    clock += 59_999;
    expect((await del()).status).toBe(429);
    clock = T1.getTime() + 60_000;
    expect((await del()).status).toBe(204);
  });

  it('tells a client with a bad token how many seconds remain in the failed-auth window', async () => {
    for (let i = 0; i < 10; i++) await del(ID, bad);
    const first = await del(ID, bad);
    expect(first.status).toBe(429);
    expect(first.headers.get('retry-after')).toBe('60');
    clock += 30_500;
    expect((await del(ID, bad)).headers.get('retry-after')).toBe('30');
    clock = T1.getTime() + 59_999;
    expect((await del(ID, bad)).headers.get('retry-after')).toBe('1');
  });

  it('tells the publisher how many seconds remain in the authenticated window', async () => {
    for (let i = 0; i < 10; i++) await del();
    clock += 1_000;
    const res = await del();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('59');
    expect(await res.json()).toEqual({ error: 'rate_limited' });
  });

  it('does not count authenticated requests against the failed-auth window', async () => {
    for (let i = 0; i < 10; i++) await del();
    expect((await del(ID, bad)).status).toBe(401);
  });
});

describe('gc failure', () => {
  const gcLine = { level: 50, event: 'gc_failed', error: 'gc boom' };

  it('keeps a successful publication 201 and logs the gc failure', async () => {
    app = build(new FailingGcStore(filesDir));
    const { form, manifestBytes } = pkg();
    const res = await put(form);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      url: `https://obscurabooks.com/books/${ID}`,
      updated_at: '2026-12-01T10:00:00.000Z',
      package_sha256: sha(manifestBytes),
    });
    expect(rows('select title from books')).toEqual([{ title: 'Нічний ліс' }]);
    expect(lines.map((l) => JSON.parse(l))).toEqual([gcLine]);
  });

  it('keeps a successful removal 204 and logs the gc failure', async () => {
    expect((await put(pkg().form)).status).toBe(201);
    app = build(new FailingGcStore(filesDir));
    expect((await del()).status).toBe(204);
    expect(rows('select edition_id from books')).toEqual([]);
    expect(lines.map((l) => JSON.parse(l))).toEqual([gcLine]);
  });

  it('lets the database error through when both the commit and gc fail', async () => {
    app = build(new FailingGcStore(filesDir));
    db.exec(`create trigger fail_boom before insert on sections when new.title = 'boom'
             begin select raise(abort, 'boom'); end`);
    const boom = { parts: [{ sections: [{ title: 'boom', paragraphs: [] }] }] };
    const res = await put(pkg({ overrides: boom }).form);
    expect(res.status).toBe(500);
    expect(rows('select edition_id from books')).toEqual([]);
    expect(lines.map((l) => JSON.parse(l))).toEqual([gcLine, { level: 50, event: 'request_failed', error: 'boom' }]);
  });
});

describe('author names', () => {
  it('stores a display_name without its surrounding whitespace', async () => {
    const overrides = { authors: [{ display_name: '  Олена Щербань \t' }] };
    expect((await put(pkg({ overrides }).form)).status).toBe(201);
    expect(rows('select display_name, slug from authors')).toEqual([
      { display_name: 'Олена Щербань', slug: 'olena-shcherban' },
    ]);
  });
});

describe('unexpected error', () => {
  it('answers 500 {error: internal} and logs request_failed with the message', async () => {
    app = build(new FailingPutStore(filesDir));
    const res = await put(pkg().form);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal' });
    expect(rows('select edition_id from books')).toEqual([]);
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ level: 50, event: 'request_failed', error: 'put boom' }]);
  });
});

describe('http exception', () => {
  it('keeps the status and response of an HTTPException and logs nothing', async () => {
    app.get('/teapot', () => {
      throw new HTTPException(418, { message: 'teapot' });
    });
    const res = await app.request('/teapot');
    expect(res.status).toBe(418);
    expect(await res.text()).toBe('teapot');
    expect(lines).toEqual([]);
  });
});

describe('manifest bytes', () => {
  it('rejects a manifest part that is not UTF-8 with 400 manifest', async () => {
    const form = pkg().form;
    form.set('manifest', new Blob([new Uint8Array([0x7b, 0xff, 0x7d])]), 'manifest.json');
    const res = await put(form);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'manifest', issues: [{ path: [], message: 'manifest is not valid JSON' }] });
  });
});
