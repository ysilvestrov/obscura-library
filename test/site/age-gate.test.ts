import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAge, safeNext, signAge } from '../../src/site/age-gate.js';
import { siteApp } from './app.js';
import { EPUB, PDF, publish, sha, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const S32 = 's'.repeat(32);
// Computed once outside the production code:
//   printf '%s' 'age_ok:<level>' | openssl dgst -sha256 -hmac '<secret>'
// (cross-checked with node's crypto.createHmac for 's'×32 at 16).
const SIG_S_16 = '9c7dfe8a6d9734265c8fb6eef4b885778911e3188e717def6e86a7982ad747b1';
const SIG_S_18 = '8defae6332585b8362f4e8a69cfab0c1ea5bff5815c935464fc2b1800e62f9b0';
const SIG_ENV_16 = 'a33714b9679961340364665f13c7d7f800531616ae11a3b305c76617adde49d0';
const SIG_ENV_18 = 'b7151a557a64f1d7a504715621d2ffdd1e65866b5a1190a8e3e75839fb0ca7d2';

const COOKIE_16 = `age_ok=16.${SIG_ENV_16}`;
const COOKIE_18 = `age_ok=18.${SIG_ENV_18}`;
// 18 signed with 's'×32 instead of the site's secret.
const FOREIGN_18 = `age_ok=18.${SIG_S_18}`;

const get = async (url: string, headers: Record<string, string> = {}) => {
  const res = await site.app.request(url, { headers });
  return {
    status: res.status,
    headers: res.headers,
    location: res.headers.get('location'),
    body: new Uint8Array(await res.arrayBuffer()),
  };
};

const postAge = async (fields: Record<string, string>) => {
  const res = await site.app.request('/age', {
    method: 'POST',
    body: new URLSearchParams(fields),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  return { status: res.status, location: res.headers.get('location'), cookie: res.headers.get('set-cookie'), html: await res.text() };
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
