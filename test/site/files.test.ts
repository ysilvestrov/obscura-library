import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentDisposition, openForRead } from '../../src/site/files.js';
import { fileOwner } from '../../src/site/queries.js';
import { siteApp } from './app.js';
import { COVER_SHA, EPUB, PDF, publish, read, sha, type Site, unpublish } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

// Every body is read, so no file stays open (Windows cannot remove an open file).
const get = async (url: string) => {
  const res = await site.app.request(url);
  return { status: res.status, headers: res.headers, body: new Uint8Array(await res.arrayBuffer()) };
};

const JPG = read('cover.jpg');
const JPG_SHA = sha(JPG);
const EPUB_SHA = sha(EPUB);
const PDF_SHA = sha(PDF);
// The sniffer reads only the head of a file, so a trailing byte gives other valid bytes.
const EPUB_2 = new Uint8Array([...EPUB, 0x0a]);
const EPUB_2_SHA = sha(EPUB_2);
const OTHER_SHA = '0'.repeat(64);

describe('GET /covers/:name', () => {
  it('serves a book cover with its bytes, type and public cache', async () => {
    await publish(site, {}, { cover: JPG });
    const res = await get(`/covers/${JPG_SHA}.jpg`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(JPG);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('content-length')).toBe(String(JPG.length));
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves a PNG cover as image/png', async () => {
    await publish(site);
    const res = await get(`/covers/${COVER_SHA}.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('serves the cover of an 18+ book', async () => {
    await publish(site, { age_rating: '18+' }, { cover: JPG });
    expect((await get(`/covers/${JPG_SHA}.jpg`)).status).toBe(200);
  });

  it.each([
    ['a sha no book has', `/covers/${OTHER_SHA}.jpg`],
    ['the right sha with the other extension', `/covers/${JPG_SHA}.png`],
    ['an EPUB sha', `/covers/${EPUB_SHA}.jpg`],
    ['upper-case hex', `/covers/${JPG_SHA.toUpperCase()}.jpg`],
    ['no extension', `/covers/${JPG_SHA}`],
    ['another extension', `/covers/${JPG_SHA}.gif`],
    ['a short sha', `/covers/${JPG_SHA.slice(1)}.jpg`],
    ['a parent path', '/covers/../x'],
    ['an encoded parent path', '/covers/..%2Fpackage.json'],
  ])('%s is 404', async (_name, url) => {
    await publish(site, {}, { cover: JPG });
    const res = await get(url);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/html; charset=UTF-8');
  });

  it('a cover is 404 after its only book is taken down', async () => {
    const id = await publish(site, {}, { cover: JPG });
    await unpublish(site, id);
    expect((await get(`/covers/${JPG_SHA}.jpg`)).status).toBe(404);
  });
});

describe('fileOwner', () => {
  it('gives the earliest published 0+ book that has the file, ignoring 16+ and 18+', async () => {
    await publish(site, { title: 'Доросла', age_rating: '18+' });
    await publish(site, { title: 'Підліткова', age_rating: '16+' });
    await publish(site, { title: 'Перша дитяча', age_rating: '0+' });
    await publish(site, { title: 'Друга дитяча', age_rating: '0+' });
    expect(fileOwner(site.db, EPUB_SHA, 'epub')).toEqual({ title: 'Перша дитяча' });
    expect(fileOwner(site.db, PDF_SHA, 'pdf')).toEqual({ title: 'Перша дитяча' });
  });

  it('does not take an EPUB sha for a PDF', async () => {
    await publish(site, { age_rating: '0+' });
    expect(fileOwner(site.db, EPUB_SHA, 'pdf')).toBeNull();
    expect(fileOwner(site.db, PDF_SHA, 'epub')).toBeNull();
  });

  it('is null when only 16+ and 18+ books have the file', async () => {
    await publish(site, { age_rating: '18+' });
    await publish(site, { age_rating: '16+' });
    expect(fileOwner(site.db, EPUB_SHA, 'epub')).toBeNull();
  });

  it('is null in an empty library', () => {
    expect(fileOwner(site.db, EPUB_SHA, 'epub')).toBeNull();
  });
});

describe('GET /files/:name', () => {
  it('serves a 0+ EPUB with its bytes, type, length, public cache and the book title', async () => {
    await publish(site, { title: 'Дитяча', age_rating: '0+' });
    const res = await get(`/files/${EPUB_SHA}.epub`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EPUB);
    expect(res.headers.get('content-type')).toBe('application/epub+zip');
    expect(res.headers.get('content-length')).toBe(String(EPUB.length));
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    // «Дитяча» in UTF-8, encoded by hand: Д D0 94, и D0 B8, т D1 82, я D1 8F, ч D1 87, а D0 B0.
    // Fallback by the KMU table: Д d, и y, т t, я ia, ч ch, а a; capital first letter kept.
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="Dytiacha.epub"; filename*=UTF-8''%D0%94%D0%B8%D1%82%D1%8F%D1%87%D0%B0.epub`,
    );
  });

  it('serves a 0+ PDF as application/pdf', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    const res = await get(`/files/${PDF_SHA}.pdf`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PDF);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Book.pdf"; filename*=UTF-8''Book.pdf`);
  });

  // Fallback: Відьма → Vidma (ь drops), «Місто» → Misto (the guillemets go), ': ' stays.
  it('encodes «Відьма: «Місто»» in filename* and transliterates the fallback', async () => {
    await publish(site, { title: 'Відьма: «Місто»', age_rating: '0+' });
    const res = await get(`/files/${EPUB_SHA}.epub`);
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="Vidma: Misto.epub"; filename*=UTF-8''%D0%92%D1%96%D0%B4%D1%8C%D0%BC%D0%B0%3A%20%C2%AB%D0%9C%D1%96%D1%81%D1%82%D0%BE%C2%BB.epub`,
    );
  });

  it('shared bytes of a 0+ and an 18+ book are served under the 0+ title, and 404 once it is gone (focus 5)', async () => {
    await publish(site, { title: 'Доросла', age_rating: '18+' });
    const child = await publish(site, { title: 'Дитяча', age_rating: '0+' });
    const before = await get(`/files/${EPUB_SHA}.epub`);
    expect(before.status).toBe(200);
    expect(before.headers.get('content-disposition')).toBe(
      `attachment; filename="Dytiacha.epub"; filename*=UTF-8''%D0%94%D0%B8%D1%82%D1%8F%D1%87%D0%B0.epub`,
    );
    await unpublish(site, child);
    expect((await get(`/files/${EPUB_SHA}.epub`)).status).toBe(404);
    expect((await get(`/files/${PDF_SHA}.pdf`)).status).toBe(404);
  });

  it('a file only an 18+ book has is 404', async () => {
    await publish(site, { title: 'Доросла', age_rating: '18+' });
    await publish(site, { title: 'Дитяча', age_rating: '0+' }, { epub: EPUB_2 });
    expect((await get(`/files/${EPUB_SHA}.epub`)).status).toBe(404);
    expect((await get(`/files/${EPUB_2_SHA}.epub`)).status).toBe(200);
  });

  it('a file only a 16+ book has is 404', async () => {
    await publish(site, { age_rating: '16+' });
    expect((await get(`/files/${EPUB_SHA}.epub`)).status).toBe(404);
    expect((await get(`/files/${PDF_SHA}.pdf`)).status).toBe(404);
  });

  it.each([
    ['a sha no book has', `/files/${OTHER_SHA}.epub`],
    ['the EPUB sha as a PDF', `/files/${EPUB_SHA}.pdf`],
    ['a cover', `/files/${COVER_SHA}.png`],
    ['upper-case hex', `/files/${EPUB_SHA.toUpperCase()}.epub`],
    ['no extension', `/files/${EPUB_SHA}`],
    ['a parent path', '/files/../package.json'],
    ['an encoded parent path', '/files/..%2Fpackage.json'],
  ])('%s is 404', async (_name, url) => {
    await publish(site, { age_rating: '0+' });
    expect((await get(url)).status).toBe(404);
  });
});

describe('GET /books/:id/download/:fmt', () => {
  it('a 0+ book redirects to /files/', async () => {
    const id = await publish(site, { age_rating: '0+' });
    const epub = await get(`/books/${id}/download/epub`);
    expect(epub.status).toBe(302);
    expect(epub.headers.get('location')).toBe(`/files/${EPUB_SHA}.epub`);
    const pdf = await get(`/books/${id}/download/pdf`);
    expect(pdf.status).toBe(302);
    expect(pdf.headers.get('location')).toBe(`/files/${PDF_SHA}.pdf`);
  });

  it('an 18+ book without the age cookie redirects to /age with the path in next', async () => {
    const id = await publish(site, { age_rating: '18+' });
    const res = await get(`/books/${id}/download/epub`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/age?next=%2Fbooks%2F${id}%2Fdownload%2Fepub`);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('a 16+ book without the age cookie redirects to /age, keeping the query in next', async () => {
    const id = await publish(site, { age_rating: '16+' });
    const res = await get(`/books/${id}/download/pdf?x=1`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/age?next=%2Fbooks%2F${id}%2Fdownload%2Fpdf%3Fx%3D1`);
  });

  it('an unknown format or book is 404', async () => {
    const id = await publish(site, { age_rating: '0+' });
    expect((await get(`/books/${id}/download/mobi`)).status).toBe(404);
    expect((await get(`/books/${id}/download/EPUB`)).status).toBe(404);
    expect((await get('/books/00000000-0000-4000-8000-ffffffffffff/download/epub')).status).toBe(404);
  });

  // The id is written out with hex letters; the redirect comes before the lookup, so the
  // book need not exist.
  it('an upper-case id is a 301 to the lower-case one', async () => {
    const res = await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E/download/pdf');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/books/0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e/download/pdf');
  });

  it('an upper-case id with an unknown format is 404 without a redirect', async () => {
    const res = await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E/download/mobi');
    expect(res.status).toBe(404);
    expect(res.headers.get('location')).toBeNull();
  });

  it('an id that is not a UUID is 404 without a redirect', async () => {
    const plain = await get('/books/ABC/download/epub');
    expect(plain.status).toBe(404);
    expect(plain.headers.get('location')).toBeNull();
    const crlf = await get('/books/X%0D%0ALocation:%20evil/download/epub');
    expect(crlf.status).toBe(404);
    expect(crlf.headers.get('location')).toBeNull();
  });
});

describe('contentDisposition', () => {
  it('replaces quotes, backslashes and non-ASCII in the fallback and encodes RFC 5987 specials', () => {
    // Encoded by hand: ' %27, space %20, ( %28, ) %29, * %2A, " %22, \ %5C.
    expect(contentDisposition(`It's (a) *test* "q" \\ x`, 'epub')).toBe(
      `attachment; filename="It's (a) *test* _q_ _ x.epub"; filename*=UTF-8''It%27s%20%28a%29%20%2Atest%2A%20%22q%22%20%5C%20x.epub`,
    );
  });

  it('replaces control characters and collapses runs of replacements', () => {
    // Я at the start of a word is ya; CR LF become one _.
    expect(contentDisposition('Я\r\nB', 'pdf')).toBe(`attachment; filename="Ya_B.pdf"; filename*=UTF-8''%D0%AF%0D%0AB.pdf`);
  });

  it('transliterates each Cyrillic word, keeping ASCII as it is', () => {
    // Щ at a word start is shch, е e; р r, а a, з z.
    expect(contentDisposition('Ще раз, Book 2', 'epub')).toBe(
      `attachment; filename="Shche raz, Book 2.epub"; filename*=UTF-8''%D0%A9%D0%B5%20%D1%80%D0%B0%D0%B7%2C%20Book%202.epub`,
    );
  });

  it('an apostrophe inside a Cyrillic word is dropped, as KMU-2010 says', () => {
    // П p, ' dropped, я ia (not at a word start), т t, ь dropped; ' %27.
    expect(contentDisposition("П'ять", 'pdf')).toBe(`attachment; filename="Piat.pdf"; filename*=UTF-8''%D0%9F%27%D1%8F%D1%82%D1%8C.pdf`);
  });

  it('a run with nothing to transliterate becomes one _', () => {
    // 日 E6 97 A5, 本 E6 9C AC.
    expect(contentDisposition('日本', 'epub')).toBe(`attachment; filename="_.epub"; filename*=UTF-8''%E6%97%A5%E6%9C%AC.epub`);
  });
});

describe('a file missing on disk', () => {
  it('is the HTML 404, not a 500', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    fs.unlinkSync(site.files.path(EPUB_SHA, 'epub'));
    const res = await get(`/files/${EPUB_SHA}.epub`);
    expect(res.status).toBe(404);
    expect(new TextDecoder().decode(res.body)).toContain('<h1>Сторінку не знайдено</h1>');
    expect(site.lines).toEqual([]);
  });

  it('is a 404 for HEAD too', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    fs.unlinkSync(site.files.path(EPUB_SHA, 'epub'));
    const res = await site.app.request(`/files/${EPUB_SHA}.epub`, { method: 'HEAD' });
    expect(res.status).toBe(404);
    expect(site.lines).toEqual([]);
  });
});

describe('openForRead', () => {
  it('is null for a file the disk lacks', async () => {
    expect(await openForRead(site.files.path(OTHER_SHA, 'epub'))).toBe(null);
  });

  it('keeps the bytes of a file removed after it was opened (a takedown racing a download)', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    const file = site.files.path(EPUB_SHA, 'epub');
    const opened = await openForRead(file);
    fs.unlinkSync(file);
    expect(opened?.size).toBe(EPUB.length);
    expect(new Uint8Array(await new Response(opened?.stream()).arrayBuffer())).toEqual(EPUB);
  });
});

describe('a file removed while its response is in flight', () => {
  it('still streams all its bytes', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    const res = await site.app.request(`/files/${EPUB_SHA}.epub`);
    fs.unlinkSync(site.files.path(EPUB_SHA, 'epub'));
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(EPUB);
  });
});

describe('HEAD', () => {
  it('a file answers with its headers and no body', async () => {
    await publish(site, { title: 'Book', age_rating: '0+' });
    const res = await site.app.request(`/files/${EPUB_SHA}.epub`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(res.headers.get('content-length')).toBe(String(EPUB.length));
    expect(res.headers.get('content-type')).toBe('application/epub+zip');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Book.epub"; filename*=UTF-8''Book.epub`);
  });

  it('a cover answers with its headers and no body', async () => {
    await publish(site, {}, { cover: JPG });
    const res = await site.app.request(`/covers/${JPG_SHA}.jpg`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(res.headers.get('content-length')).toBe(String(JPG.length));
  });
});
