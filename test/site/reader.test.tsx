import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSection, sectionCount } from '../../src/site/queries.js';
import { siteApp } from './app.js';
import { COOKIE_16, COOKIE_18, FOREIGN_18, publish, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const get = async (url: string, headers: Record<string, string> = {}) => {
  const res = await site.app.request(url, { headers });
  return {
    status: res.status,
    location: res.headers.get('location'),
    cache: res.headers.get('cache-control'),
    html: await res.text(),
  };
};

const SECTION_3 = [
  [{ text: 'Був ' }, { text: 'жирний', bold: true, italic: true }, { text: ' і ' }, { text: 'тільки', bold: true }],
  [{ text: 'Курсив', italic: true }],
];

// Two titled parts of two sections each; the second part is «Частина друга».
const PARTS = [
  {
    title: 'Частина перша',
    sections: [
      { title: 'Розділ 1', paragraphs: [[{ text: 'Один.' }]] },
      { title: 'Розділ 2', paragraphs: [[{ text: 'Два.' }]] },
    ],
  },
  {
    title: 'Частина друга',
    sections: [
      {
        title: 'Розділ 3',
        paragraphs: SECTION_3,
      },
      { title: 'Розділ 4', paragraphs: [[{ text: 'Кінець.' }]] },
    ],
  },
];

const publishBook = (rating: '0+' | '16+' | '18+' = '0+') =>
  publish(site, { title: 'Нічний ліс', age_rating: rating, parts: PARTS });

describe('queries', () => {
  it('sectionCount counts the sections of a book; an unknown book has none', async () => {
    const id = await publishBook();
    expect(sectionCount(site.db, id)).toBe(4);
    expect(sectionCount(site.db, '00000000-0000-4000-8000-ffffffffffff')).toBe(0);
  });

  it('getSection gives the title, the part title on the first section of a part, and the paragraphs', async () => {
    const id = await publishBook();
    expect(getSection(site.db, id, 3)).toEqual({
      title: 'Розділ 3',
      partTitle: 'Частина друга',
      paragraphs: SECTION_3,
    });
    expect(getSection(site.db, id, 4)).toEqual({ title: 'Розділ 4', paragraphs: [[{ text: 'Кінець.' }]] });
    expect(getSection(site.db, id, 5)).toBeNull();
  });

  it('an untitled or blank part gives no part title', async () => {
    const id = await publish(site, {
      parts: [
        { sections: [{ title: 'А', paragraphs: [[{ text: 'а' }]] }] },
        { title: '  ', sections: [{ title: 'Б', paragraphs: [[{ text: 'б' }]] }] },
      ],
    });
    expect(getSection(site.db, id, 1)).toEqual({ title: 'А', paragraphs: [[{ text: 'а' }]] });
    expect(getSection(site.db, id, 2)).toEqual({ title: 'Б', paragraphs: [[{ text: 'б' }]] });
  });
});

describe('GET /books/:id/read/:n', () => {
  it('shows the part label over the first section of a part, the section and its runs', async () => {
    const id = await publishBook();
    const res = await get(`/books/${id}/read/3`);
    expect(res.status).toBe(200);
    expect(res.cache).toBe('private, no-cache');
    expect(res.html).toContain('<title>Розділ 3 — Нічний ліс — Бібліотека Obscura</title>');
    expect(res.html).toContain(
      '<article class="reader"><p class="meta"><a href="/books/' +
        id +
        '">Нічний ліс</a></p><p class="part">Частина друга</p><h1>Розділ 3</h1>' +
        '<p>Був <strong><em>жирний</em></strong> і <strong>тільки</strong></p><p><em>Курсив</em></p>',
    );
    expect(res.html).not.toContain('noindex');
  });

  it('the second section of a part has no part label', async () => {
    const id = await publishBook();
    const res = await get(`/books/${id}/read/4`);
    expect(res.status).toBe(200);
    expect(res.html).toContain('<h1>Розділ 4</h1><p>Кінець.</p>');
    expect(res.html).not.toContain('class="part"');
  });

  it('navigation links the neighbours and the contents', async () => {
    const id = await publishBook();
    const res = await get(`/books/${id}/read/2`);
    expect(res.html).toContain(
      `<nav class="reader-nav" aria-label="Розділи книжки"><a href="/books/${id}/read/1">← Попередній</a>` +
        `<a href="/books/${id}#toc">Зміст</a><a href="/books/${id}/read/3">Наступний →</a></nav>`,
    );
  });

  it('the first section has no previous link and the last no next link', async () => {
    const id = await publishBook();
    const first = await get(`/books/${id}/read/1`);
    expect(first.html).toContain(
      `<nav class="reader-nav" aria-label="Розділи книжки"><a href="/books/${id}#toc">Зміст</a>` +
        `<a href="/books/${id}/read/2">Наступний →</a></nav>`,
    );
    expect(first.html).not.toContain('← Попередній');
    const last = await get(`/books/${id}/read/4`);
    expect(last.html).toContain(
      `<nav class="reader-nav" aria-label="Розділи книжки"><a href="/books/${id}/read/3">← Попередній</a>` +
        `<a href="/books/${id}#toc">Зміст</a></nav>`,
    );
    expect(last.html).not.toContain('Наступний →');
  });

  it.each(['0', '5', 'abc', '01', '1e0', '-1', '2.0', '99999999999999999999'])('n=%s is 404', async (n) => {
    const id = await publishBook();
    const res = await get(`/books/${id}/read/${n}`);
    expect(res.status).toBe(404);
    expect(res.html).toContain('<h1>Сторінку не знайдено</h1>');
  });

  it('an unknown book is 404', async () => {
    expect((await get('/books/00000000-0000-4000-8000-ffffffffffff/read/1')).status).toBe(404);
  });

  // The id is written out with hex letters; the redirect comes before the lookup, so the
  // book need not exist.
  it('an upper-case id is a 301 to the lower-case one', async () => {
    const res = await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E/read/2');
    expect(res.status).toBe(301);
    expect(res.location).toBe('/books/0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e/read/2');
  });

  it('an upper-case id with a malformed section number is 404 without a redirect', async () => {
    expect(await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E/read/01')).toMatchObject({ status: 404, location: null });
    expect(await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E/read/x%0D%0Ay')).toMatchObject({
      status: 404,
      location: null,
    });
  });

  it('an id that is not a UUID is 404 without a redirect', async () => {
    expect(await get('/books/ABC/read/1')).toMatchObject({ status: 404, location: null });
    expect(await get('/books/X%0D%0ALocation:%20evil/read/1')).toMatchObject({ status: 404, location: null });
  });

  it('escapes the section text, titles and part title (focus 2)', async () => {
    const id = await publish(site, {
      title: '<script>alert(1)</script>',
      age_rating: '0+',
      parts: [
        {
          title: '"><img src=x>',
          sections: [{ title: '<b>т</b>', paragraphs: [[{ text: '<script>x</script>' }, { text: '"><img src=x>', bold: true }]] }],
        },
      ],
    });
    const res = await get(`/books/${id}/read/1`);
    expect(res.html).toContain('<p>&lt;script&gt;x&lt;/script&gt;<strong>&quot;&gt;&lt;img src=x&gt;</strong></p>');
    expect(res.html).toContain('<p class="part">&quot;&gt;&lt;img src=x&gt;</p><h1>&lt;b&gt;т&lt;/b&gt;</h1>');
    expect(res.html).toContain('<title>&lt;b&gt;т&lt;/b&gt; — &lt;script&gt;alert(1)&lt;/script&gt; — Бібліотека Obscura</title>');
    expect(res.html).not.toContain('<script>');
    expect(res.html).not.toContain('<img src=x>');
  });
});

describe('age gate on reading (focus 3)', () => {
  it('an 18+ book without a cookie redirects to /age with the path in next', async () => {
    const id = await publishBook('18+');
    const res = await get(`/books/${id}/read/1`);
    expect(res.status).toBe(302);
    expect(res.location).toBe(`/age?next=%2Fbooks%2F${id}%2Fread%2F1`);
    expect(res.cache).toBe('private, no-store');
  });

  it.each([
    ['a foreign signature', FOREIGN_18],
    ['a 16 cookie', COOKIE_16],
    ['an unsigned 18', 'age_ok=18'],
  ])('an 18+ book with %s redirects to /age', async (_name, cookie) => {
    const id = await publishBook('18+');
    const res = await get(`/books/${id}/read/1`, { cookie });
    expect(res.status).toBe(302);
    expect(res.location).toBe(`/age?next=%2Fbooks%2F${id}%2Fread%2F1`);
  });

  it('an 18+ book with a valid 18 cookie is read, with noindex', async () => {
    const id = await publishBook('18+');
    const res = await get(`/books/${id}/read/1`, { cookie: COOKIE_18 });
    expect(res.status).toBe(200);
    expect(res.html).toContain('<h1>Розділ 1</h1>');
    expect(res.html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('a 16+ book is read with a 16 cookie and with an 18 cookie, with noindex', async () => {
    const id = await publishBook('16+');
    const sixteen = await get(`/books/${id}/read/2`, { cookie: COOKIE_16 });
    expect(sixteen.status).toBe(200);
    expect(sixteen.html).toContain('<h1>Розділ 2</h1>');
    expect(sixteen.html).toContain('<meta name="robots" content="noindex"/>');
    const eighteen = await get(`/books/${id}/read/2`, { cookie: COOKIE_18 });
    expect(eighteen.status).toBe(200);
  });

  it('a 16+ book without a cookie redirects, keeping the query', async () => {
    const id = await publishBook('16+');
    const res = await get(`/books/${id}/read/2?x=1`);
    expect(res.status).toBe(302);
    expect(res.location).toBe(`/age?next=%2Fbooks%2F${id}%2Fread%2F2%3Fx%3D1`);
  });
});

describe('book page', () => {
  it('the contents block is the #toc target', async () => {
    const id = await publishBook();
    const html = await (await site.app.request(`/books/${id}`)).text();
    expect(html).toContain('<section class="book-text" id="toc"><h2>Зміст</h2><ul class="toc">');
  });

  it('the annotation and the contents sit in the info column, after the buttons', async () => {
    const id = await publishBook();
    const html = await (await site.app.request(`/books/${id}`)).text();
    expect(html).toContain('PDF</a></p><section class="book-text"><h2>Анотація</h2><p>Коротка анотація.</p></section><section class="book-text" id="toc">');
    expect(html).toContain('</ul></section></div></article></main>');
    expect(html).not.toContain('class="prose"');
  });
});
