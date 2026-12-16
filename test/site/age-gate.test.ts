import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAge, safeNext, signAge } from '../../src/site/age-gate.js';
import { siteApp } from './app.js';
import {
  COOKIE_16,
  COOKIE_18,
  EPUB,
  FOREIGN_18,
  PDF,
  publish,
  S32,
  SIG_ENV_16,
  SIG_ENV_18,
  SIG_S_16,
  SIG_S_18,
  sha,
  type Site,
} from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const get = async (url: string, headers: Record<string, string> = {}) => {
  const res = await site.app.request(url, { headers });
  return {
    status: res.status,
    headers: res.headers,
    location: res.headers.get('location'),
    body: new Uint8Array(await res.arrayBuffer()),
  };
};

const FORM = 'application/x-www-form-urlencoded';

const postAge = async (fields: Record<string, string>, headers: Record<string, string> = {}) => postRaw(String(new URLSearchParams(fields)), headers);

const postRaw = async (body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) => {
  const res = await site.app.request('/age', {
    method: 'POST',
    body,
    headers: { 'content-type': FORM, ...headers },
    duplex: 'half',
  } as RequestInit);
  return { status: res.status, location: res.headers.get('location'), cookie: res.headers.get('set-cookie'), html: await res.text() };
};

// A valid form padded with an extra field to exactly `size` bytes.
const padded = (size: number) => {
  const head = 'level=18&next=%2F&pad=';
  return head + 'x'.repeat(size - head.length);
};

// A stream of the body in two chunks and no Content-Length, as a chunked upload arrives.
const streamOf = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 1000));
      controller.enqueue(bytes.slice(1000));
      controller.close();
    },
  });
};

describe('signAge', () => {
  it('signs the level with HMAC-SHA256 of age_ok:<level>', () => {
    expect(signAge(S32, 16)).toBe(`16.${SIG_S_16}`);
    expect(signAge(S32, 18)).toBe(`18.${SIG_S_18}`);
  });
});

describe('readAge', () => {
  it('reads a valid 16 and 18', () => {
    expect(readAge(S32, `16.${SIG_S_16}`)).toBe(16);
    expect(readAge(S32, `18.${SIG_S_18}`)).toBe(18);
  });

  it('gives 0 for a missing, unsigned, malformed or foreign value', () => {
    expect(readAge(S32, undefined)).toBe(0);
    expect(readAge(S32, '')).toBe(0);
    expect(readAge(S32, '18')).toBe(0);
    expect(readAge(S32, '18.')).toBe(0);
    expect(readAge(S32, `17.${SIG_S_16}`)).toBe(0);
    expect(readAge(S32, `18.${SIG_S_16}`)).toBe(0);
    expect(readAge(S32, `18.${SIG_S_18.toUpperCase()}`)).toBe(0);
    expect(readAge(S32, `18.${SIG_S_18.slice(0, 62)}`)).toBe(0);
    expect(readAge(S32, `18.${SIG_S_18}00`)).toBe(0);
    expect(readAge(S32, `18.${SIG_ENV_18}`)).toBe(0);
    expect(readAge(S32, ` 18.${SIG_S_18}`)).toBe(0);
  });
});

describe('safeNext', () => {
  it('keeps a local path with its query', () => {
    expect(safeNext('/books/x/read/2?x=1')).toBe('/books/x/read/2?x=1');
    expect(safeNext('/')).toBe('/');
  });

  it('gives / for anything that could leave the site or is not a path', () => {
    expect(safeNext(undefined)).toBe('/');
    expect(safeNext('')).toBe('/');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('javascript:alert(1)')).toBe('/');
    expect(safeNext('books')).toBe('/');
    expect(safeNext('/\t/evil.com')).toBe('/');
    expect(safeNext('/a\r\nLocation: x')).toBe('/');
    expect(safeNext('/a\x7f')).toBe('/');
  });

  it('accepts 512 characters and refuses 513', () => {
    const p512 = `/${'a'.repeat(511)}`;
    expect(safeNext(p512)).toBe(p512);
    expect(safeNext(`/${'a'.repeat(512)}`)).toBe('/');
  });
});

describe('GET /age', () => {
  it('asks for the age with two forms carrying next, and is noindex', async () => {
    const res = await site.app.request('/age?next=%2Fbooks%2Fx%2Fread%2F1');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain('<title>Вміст для дорослих — Бібліотека Obscura</title>');
    expect(html).toContain(
      '<form method="post" action="/age"><input type="hidden" name="level" value="16"/>' +
        '<input type="hidden" name="next" value="/books/x/read/1"/><button type="submit">Мені є 16</button></form>',
    );
    expect(html).toContain(
      '<form method="post" action="/age"><input type="hidden" name="level" value="18"/>' +
        '<input type="hidden" name="next" value="/books/x/read/1"/><button type="submit">Мені є 18</button></form>',
    );
    expect(html).toContain('<a href="/">Повернутися до каталогу</a>');
  });

  it('escapes next in the hidden inputs', async () => {
    const res = await site.app.request(`/age?next=${encodeURIComponent('/"><script>x</script>')}`);
    const html = await res.text();
    expect(html).toContain('name="next" value="/&quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
    expect(html).not.toContain('<script>x</script>');
  });
});

describe('POST /age', () => {
  it('sets the signed cookie with exact attributes and redirects to next', async () => {
    const res = await postAge({ level: '18', next: '/books/abc/read/2?x=1' });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/books/abc/read/2?x=1');
    expect(res.cookie).toBe(`age_ok=18.${SIG_ENV_18}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });

  it('signs level 16', async () => {
    const res = await postAge({ level: '16', next: '/' });
    expect(res.status).toBe(303);
    expect(res.cookie).toBe(`age_ok=16.${SIG_ENV_16}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });

  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', ''])(
    'next=%j goes to / (focus 4)',
    async (next) => {
      const res = await postAge({ level: '18', next });
      expect(res.status).toBe(303);
      expect(res.location).toBe('/');
    },
  );

  it('a missing next goes to /', async () => {
    const res = await postAge({ level: '18' });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/');
  });

  // в D0 B2, і D1 96, д D0 B4, ь D1 8C, м D0 BC, а D0 B0: the redirect percent-encodes it.
  it('a non-ASCII next is kept, percent-encoded in Location', async () => {
    const res = await postAge({ level: '18', next: '/?q=відьма' });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/?q=%D0%B2%D1%96%D0%B4%D1%8C%D0%BC%D0%B0');
  });

  it.each(['17', '', '18 ', '0', '160'])('level=%j is 400 with no cookie', async (level) => {
    const res = await postAge({ level, next: '/' });
    expect(res.status).toBe(400);
    expect(res.cookie).toBeNull();
  });

  it('a missing level is 400', async () => {
    const res = await postAge({ next: '/' });
    expect(res.status).toBe(400);
    expect(res.cookie).toBeNull();
  });
});

describe('POST /age body limit', () => {
  it('a 2048-byte form is accepted', async () => {
    const res = await postRaw(padded(2048), { 'content-length': '2048' });
    expect(res.status).toBe(303);
    expect(res.cookie).toBe(`age_ok=18.${SIG_ENV_18}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });

  it('a 2049-byte form is the HTML 400 with no cookie', async () => {
    const res = await postRaw(padded(2049), { 'content-length': '2049' });
    expect(res.status).toBe(400);
    expect(res.cookie).toBeNull();
  });

  it('a 3 KB form with Content-Length is the HTML 400 with no cookie', async () => {
    const res = await postRaw(padded(3072), { 'content-length': '3072' });
    expect(res.status).toBe(400);
    expect(res.cookie).toBeNull();
    expect(res.html).toContain('<h1>Некоректний запит</h1>');
  });

  it('a 3 KB streamed form without Content-Length is the HTML 400 with no cookie and no error logged', async () => {
    site.lines.length = 0;
    const res = await postRaw(streamOf(padded(3072)));
    expect(res.status).toBe(400);
    expect(res.cookie).toBeNull();
    expect(res.html).toContain('<h1>Некоректний запит</h1>');
    expect(site.lines).toEqual([]);
  });

  it('a 2048-byte streamed form is accepted', async () => {
    const res = await postRaw(streamOf(padded(2048)));
    expect(res.status).toBe(303);
    expect(res.location).toBe('/');
  });
});

describe('POST /age from another site', () => {
  it.each([
    ['Sec-Fetch-Site: cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['Sec-Fetch-Site: same-site', { 'sec-fetch-site': 'same-site' }],
    ['a foreign Origin', { origin: 'https://evil.example' }],
    ['Origin: null', { origin: 'null' }],
    ['the site origin on another port', { origin: 'https://obscurabooks.com:8443' }],
    ['the site origin over http', { origin: 'http://obscurabooks.com' }],
  ])('%s is the HTML 403 with noindex and no cookie', async (_name, headers) => {
    const res = await postAge({ level: '18', next: '/' }, headers);
    expect(res.status).toBe(403);
    expect(res.cookie).toBeNull();
    expect(res.location).toBeNull();
    expect(res.html).toContain('<h1>Запит відхилено</h1>');
    expect(res.html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('Sec-Fetch-Site wins over a matching Origin', async () => {
    const res = await postAge({ level: '18', next: '/' }, { 'sec-fetch-site': 'cross-site', origin: 'https://obscurabooks.com' });
    expect(res.status).toBe(403);
    expect(res.cookie).toBeNull();
  });

  it('the origin is checked before the body: an oversized or invalid form from another site is 403', async () => {
    const big = await postRaw(padded(3072), { 'content-length': '3072', 'sec-fetch-site': 'cross-site' });
    expect(big.status).toBe(403);
    const invalid = await postAge({ level: '17' }, { 'sec-fetch-site': 'cross-site' });
    expect(invalid.status).toBe(403);
  });

  it.each([
    ['Sec-Fetch-Site: same-origin', { 'sec-fetch-site': 'same-origin' }],
    ['Sec-Fetch-Site: none', { 'sec-fetch-site': 'none' }],
    ['the site Origin without Sec-Fetch-Site', { origin: 'https://obscurabooks.com' }],
    ['neither header (an old client)', {}],
  ])('%s sets the cookie', async (_name, headers) => {
    const res = await postAge({ level: '18', next: '/' }, headers);
    expect(res.status).toBe(303);
    expect(res.cookie).toBe(`age_ok=18.${SIG_ENV_18}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });
});

describe('POST /age never lowers the confirmed age', () => {
  it('a valid 18 cookie and level 16 keep 18: no Set-Cookie', async () => {
    const res = await postAge({ level: '16', next: '/x' }, { cookie: COOKIE_18 });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/x');
    expect(res.cookie).toBeNull();
  });

  it('a foreign 18 cookie and level 16 set 16', async () => {
    const res = await postAge({ level: '16', next: '/' }, { cookie: FOREIGN_18 });
    expect(res.cookie).toBe(`age_ok=16.${SIG_ENV_16}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });

  it('a valid 16 cookie and level 18 raise it to 18', async () => {
    const res = await postAge({ level: '18', next: '/' }, { cookie: COOKIE_16 });
    expect(res.cookie).toBe(`age_ok=18.${SIG_ENV_18}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });
});

describe('gated download (focus 3)', () => {
  it('an 18+ book with a valid cookie is served privately with its bytes and its own title', async () => {
    // A 0+ book with the same bytes and another title is published first: the gated download
    // still carries the 18+ book's own title.
    await publish(site, { title: 'Дитяча', age_rating: '0+' });
    const id = await publish(site, { title: 'Відьма: «Місто»', age_rating: '18+' });
    const res = await get(`/books/${id}/download/epub`, { cookie: COOKIE_18 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EPUB);
    expect(res.headers.get('content-type')).toBe('application/epub+zip');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    // Fallback by hand from the KMU table: Відьма → Vidma, «Місто» → Misto.
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="Vidma: Misto.epub"; filename*=UTF-8''%D0%92%D1%96%D0%B4%D1%8C%D0%BC%D0%B0%3A%20%C2%AB%D0%9C%D1%96%D1%81%D1%82%D0%BE%C2%BB.epub`,
    );
  });

  it.each([
    ['no cookie', {}],
    ['a 16 cookie', { cookie: COOKIE_16 }],
    ['a foreign signature', { cookie: FOREIGN_18 }],
    ['an unsigned 18', { cookie: 'age_ok=18' }],
  ])('an 18+ book with %s redirects to /age', async (_name, headers) => {
    const id = await publish(site, { age_rating: '18+' });
    const res = await get(`/books/${id}/download/epub`, headers);
    expect(res.status).toBe(302);
    expect(res.location).toBe(`/age?next=%2Fbooks%2F${id}%2Fdownload%2Fepub`);
  });

  it('a 16+ book is downloaded with an 18 cookie', async () => {
    const id = await publish(site, { age_rating: '16+' });
    const res = await get(`/books/${id}/download/pdf`, { cookie: COOKIE_18 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PDF);
  });

  it('/files/ of a file only an 18+ book has is 404 even with a valid cookie', async () => {
    await publish(site, { age_rating: '18+' });
    const res = await get(`/files/${sha(EPUB)}.epub`, { cookie: COOKIE_18 });
    expect(res.status).toBe(404);
  });
});
