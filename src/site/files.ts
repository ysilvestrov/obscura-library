import { type FileHandle, open, stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { Context, Hono } from 'hono';
import type { FileExt, FileStore } from '../storage/files.js';
import { requireAge } from './age-gate.js';
import { editionIdGate } from './book.js';
import { transliterate } from '../storage/slug.js';
import { renderNotFound } from './pages.js';
import { fileOwner, getBook, hasCover } from './queries.js';
import type { CountVisit } from './visit.js';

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

// A run of non-ASCII characters in the KMU-2010 transliteration (lower-case, words joined by
// "-"), with a capital first letter when the run's first letter is a capital; "_" when nothing
// is left (CJK, emoji, guillemets alone).
function asciiRun(run: string): string {
  const t = transliterate(run);
  if (t === '') return '_';
  const letter = /\p{L}/u.exec(run)?.[0] ?? '';
  return letter !== letter.toLowerCase() ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/**
 * `attachment` with the book title as the file name: an ASCII fallback in `filename` (each run
 * of non-ASCII characters, with an ASCII apostrophe inside a word, transliterated; then control characters, `"` and `\` become `_`, and
 * runs of `_` collapse) and the exact title in `filename*` (RFC 5987: UTF-8, percent-encoded,
 * `'()*` included).
 */
export function contentDisposition(title: string, ext: 'epub' | 'pdf'): string {
  const ascii = title
    .replace(/[^\x00-\x7f]+(?:'[^\x00-\x7f]+)*/g, asciiRun)
    .replace(/[^\x20-\x7e]|["\\]/g, '_')
    .replace(/_+/g, '_');
  const encoded = encodeURIComponent(title).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}.${ext}"; filename*=UTF-8''${encoded}.${ext}`;
}

/**
 * Opens a file for streaming: its size and a stream of its bytes, read through the same handle,
 * or null when the disk lacks the file. A file removed after it was opened (a takedown or gc
 * racing a download) keeps streaming the bytes it had. The stream closes the handle when it
 * ends, fails or is cancelled, so the caller must take the stream.
 */
export async function openForRead(file: string): Promise<{ size: number; stream: () => ReadableStream<Uint8Array> } | null> {
  let handle: FileHandle;
  try {
    handle = await open(file, 'r');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  try {
    const { size } = await handle.stat();
    return { size, stream: () => Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array> };
  } catch (err) {
    await handle.close();
    throw err;
  }
}

// Streams the file from disk instead of reading it into memory. Hono answers HEAD by running
// the GET handler and dropping the body, so HEAD only stats the file and opens nothing: a
// dropped stream would keep its file open. GET opens the file first and stats and streams it
// through that handle, so a file removed between the check and the read cannot turn a 200 into
// a broken body. A file the disk lacks (a stale row, or a takedown that won the race) is the
// HTML 404; any other error stays a 500.
async function sendFile(c: Context, file: string, ext: FileExt, headers: Record<string, string>): Promise<Response> {
  const init = (size: number) => ({
    status: 200,
    headers: { 'Content-Type': TYPES[ext], 'Content-Length': String(size), ...headers },
  });
  if (c.req.method === 'HEAD') {
    let size: number;
    try {
      ({ size } = await stat(file));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return renderNotFound(c);
      throw err;
    }
    return new Response(null, init(size));
  }
  const opened = await openForRead(file);
  if (opened === null) return renderNotFound(c);
  return new Response(opened.stream() as unknown as ConstructorParameters<typeof Response>[0], init(opened.size));
}

// Whether the disk has the file; any error other than its absence stays a 500.
async function isOnDisk(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

export function registerFiles(
  app: Hono,
  db: DatabaseSync,
  files: FileStore,
  ageSecret: string,
  count: CountVisit,
): void {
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

  // The one address the site links downloads by, so each is counted here (STATS-001). A 0+ book
  // goes on to its public /files/ URL, which Cloudflare may answer; the redirect itself is never
  // cached. A 16+ or 18+ book is served here, behind the age gate, and never cached.
  app.get('/books/:id/download/:fmt', async (c) => {
    const fmt = c.req.param('fmt');
    if (fmt !== 'epub' && fmt !== 'pdf') return renderNotFound(c);
    const id = c.req.param('id');
    const canonical = editionIdGate(c, id, `/download/${fmt}`);
    if (canonical !== null) return canonical;
    const book = getBook(db, id);
    if (book === null) return renderNotFound(c);
    const sha = book[fmt].sha;
    if (book.ageRating === '0+') {
      if (!(await isOnDisk(files.path(sha, fmt)))) return renderNotFound(c);
      count(c, fmt, book.editionId);
      c.header('Cache-Control', GATED_CACHE);
      return c.redirect(`/files/${sha}.${fmt}`, 302);
    }
    const gate = requireAge(c, book.ageRating, ageSecret);
    if (gate !== null) return gate;
    const file = await sendFile(c, files.path(sha, fmt), fmt, {
      'Cache-Control': GATED_CACHE,
      'Content-Disposition': contentDisposition(book.title, fmt),
    });
    if (file.status === 200) count(c, fmt, book.editionId);
    return file;
  });
}
