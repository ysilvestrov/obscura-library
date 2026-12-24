import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { excerpt } from '../../src/site/book.js';
import { setAssetVersions } from '../../src/site/layout.js';
import { getBook } from '../../src/site/queries.js';
import { ENV, siteApp } from './app.js';
import { COVER_SHA, EPUB, MADE_UP_VERSIONS, PDF, publish, sha, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
  // Made-up versions after siteApp set the real ones: the real ones are pinned in static.test.ts.
  setAssetVersions(MADE_UP_VERSIONS);
});
afterEach(() => site.close());

const get = async (url: string) => {
  const res = await site.app.request(url);
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
};

const EPUB_SHA = sha(EPUB);
const PDF_SHA = sha(PDF);

// Three parts: titled, untitled, titled. Only the first section of a titled part carries it.
const PARTS = [
  {
    title: 'Частина перша',
    sections: [
      { title: 'Розділ 1', paragraphs: [[{ text: 'Один.' }]] },
      { title: 'Розділ 2', paragraphs: [[{ text: 'Два.' }]] },
    ],
  },
  { sections: [{ title: 'Розділ 3', paragraphs: [[{ text: 'Три.' }]] }] },
  { title: 'Частина третя', sections: [{ title: 'Розділ 4', paragraphs: [[{ text: 'Чотири.' }]] }] },
];

describe('getBook', () => {
  it('gives the card, the details, the files and the table of contents', async () => {
    const id = await publish(site, {
      title: 'Нічний ліс',
      annotation: 'Перший абзац.\nДругий абзац.',
      cycle_title: 'Ліси',
      cycle_number: 2,
      parts: PARTS,
    });
    expect(getBook(site.db, id)).toEqual({
      editionId: id,
      title: 'Нічний ліс',
      authors: [
        { slug: 'olena-shcherban', name: 'Олена Щербань' },
        { slug: 'andrii-yizhakevych', name: 'Андрій Їжакевич' },
      ],
      ageRating: '16+',
      aiInvolvement: 'assisted',
      coverUrl: `/covers/${COVER_SHA}.png`,
      series: { slug: 'lisy', title: 'Ліси', number: 2 },
      annotation: 'Перший абзац.\nДругий абзац.',
      language: 'uk',
      wordCount: 1234,
      genres: [
        { code: 'sf_fantasy', label: 'Фентезі' },
        { code: 'thriller', label: 'Трилер' },
      ],
      publishedAt: '1970-01-01T00:01:00.000Z',
      updatedAt: '1970-01-01T00:01:00.000Z',
      epub: { sha: EPUB_SHA },
      pdf: { sha: PDF_SHA },
      cover: { sha: COVER_SHA, ext: 'png' },
      toc: [
        { position: 1, title: 'Розділ 1', partTitle: 'Частина перша' },
        { position: 2, title: 'Розділ 2' },
        { position: 3, title: 'Розділ 3' },
        { position: 4, title: 'Розділ 4', partTitle: 'Частина третя' },
      ],
    });
  });

  it('keeps the genres in manifest order', async () => {
    const id = await publish(site, {
      genres: [
        { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' },
        { code: 'sf_fantasy', label_uk: 'Фентезі', label_en: 'Fantasy' },
      ],
    });
    expect(getBook(site.db, id)?.genres.map((g) => g.code)).toEqual(['thriller', 'sf_fantasy']);
  });

  it('is null for an unknown book', () => {
    expect(getBook(site.db, '00000000-0000-4000-8000-ffffffffffff')).toBeNull();
  });
});

describe('GET /books/:id', () => {
  it('shows the cover, title, authors, series, genres, rating, AI statement, words and the read button', async () => {
    const id = await publish(site, {
      title: 'Нічний ліс',
      annotation: 'Перший абзац.\nДругий абзац.',
      cycle_title: 'Ліси',
      cycle_number: 2,
      parts: PARTS,
    });
    const { status, html } = await get(`/books/${id}`);
    expect(status).toBe(200);
    expect(html).toContain(`<img class="book-cover" src="/covers/${COVER_SHA}.png" alt="Нічний ліс"/>`);
    expect(html).toContain('<h1>Нічний ліс</h1>');
    expect(html).toContain(
      '<p class="meta"><a href="/authors/olena-shcherban">Олена Щербань</a>, <a href="/authors/andrii-yizhakevych">Андрій Їжакевич</a></p>',
    );
    expect(html).toContain('<p class="meta">Серія: <a href="/series/lisy">Ліси</a>, книга 2</p>');
    expect(html).toContain(
      '<p class="meta"><a href="/genres/sf_fantasy">Фентезі</a>, <a href="/genres/thriller">Трилер</a></p>',
    );
    expect(html).toContain(
      '<p class="meta"><span class="badge">16+</span> <img class="ai-icon" src="/static/ai-assisted.png?v=222222222222" width="32" height="32" ' +
        'alt="Участь ШІ (за словами автора): З допомогою ШІ" title="Участь ШІ (за словами автора): З допомогою ШІ"/></p>',
    );
    expect(html).toContain('<p class="meta">Слів: 1234</p>');
    expect(html).toContain(`<a class="button" href="/books/${id}/read/1">Читати</a>`);
    expect(html).toContain('<p>Перший абзац.</p><p>Другий абзац.</p>');
    expect(html).toContain(
      `<ul class="toc"><li class="toc-part">Частина перша</li><li><a href="/books/${id}/read/1">Розділ 1</a></li>` +
        `<li><a href="/books/${id}/read/2">Розділ 2</a></li><li><a href="/books/${id}/read/3">Розділ 3</a></li>` +
        `<li class="toc-part">Частина третя</li><li><a href="/books/${id}/read/4">Розділ 4</a></li></ul>`,
    );
  });

  it('a book without a series has no series line', async () => {
    const id = await publish(site);
    expect((await get(`/books/${id}`)).html).not.toContain('Серія:');
  });

  it('a 0+ book links its downloads through the server', async () => {
    const id = await publish(site, { age_rating: '0+' });
    const { html } = await get(`/books/${id}`);
    expect(html).toContain(`<a href="/books/${id}/download/epub">EPUB</a>`);
    expect(html).toContain(`<a href="/books/${id}/download/pdf">PDF</a>`);
  });

  it('an 18+ book links the gated downloads and never /files/', async () => {
    const id = await publish(site, { age_rating: '18+' });
    const { status, html } = await get(`/books/${id}`);
    expect(status).toBe(200);
    expect(html).toContain(`<a href="/books/${id}/download/epub">EPUB</a>`);
    expect(html).toContain(`<a href="/books/${id}/download/pdf">PDF</a>`);
    expect(html).not.toContain('/files/');
    expect(html).toContain('<span class="badge">18+</span>');
  });

  // Fixture ids have no hex letters, so this one is written out; the redirect comes before
  // the lookup.
  it('an upper-case id is a 301 to the lower-case one', async () => {
    const res = await get('/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E');
    expect(res.status).toBe(301);
    expect(res.location).toBe('/books/0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e');
  });

  it('an unknown UUID is 404', async () => {
    const res = await get('/books/00000000-0000-4000-8000-ffffffffffff');
    expect(res.status).toBe(404);
    expect(res.html).toContain('<h1>Сторінку не знайдено</h1>');
  });

  it('an id that is not a UUID is 404 without a redirect', async () => {
    expect(await get('/books/ABC')).toMatchObject({ status: 404, location: null });
    expect(await get('/books/X%0D%0ALocation:%20evil')).toMatchObject({ status: 404, location: null });
  });

  it('is HTML with private, no-cache', async () => {
    const id = await publish(site);
    const res = await site.app.request(`/books/${id}`);
    await res.text();
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
  });
});

describe('Open Graph', () => {
  it.each(['', ' \n\t '])('a blank annotation %j gives no description and no og:description', async (annotation) => {
    const id = await publish(site, { annotation });
    const { status, html } = await get(`/books/${id}`);
    expect(status).toBe(200);
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain('og:description');
    expect(html).toContain('<meta property="og:type" content="book"/>');
  });

  it('names the book, its cover, its page and type book', async () => {
    const id = await publish(site, { title: 'Нічний ліс', annotation: 'Коротко.' });
    const { html } = await get(`/books/${id}`);
    expect(html).toContain('<meta property="og:title" content="Нічний ліс"/>');
    expect(html).toContain('<meta property="og:type" content="book"/>');
    expect(html).toContain(`<meta property="og:url" content="https://obscurabooks.com/books/${id}"/>`);
    expect(html).toContain(`<meta property="og:image" content="https://obscurabooks.com/covers/${COVER_SHA}.png"/>`);
    expect(html).toContain('<meta property="og:description" content="Коротко."/>');
    expect(html).toContain('<meta name="description" content="Коротко."/>');
  });

  it('a base URL with a trailing slash gives no double slash', async () => {
    site.close();
    site = siteApp({ ...ENV, PUBLIC_BASE_URL: 'https://obscurabooks.com/' });
    const id = await publish(site);
    const { html } = await get(`/books/${id}`);
    expect(html).toContain(`<meta property="og:url" content="https://obscurabooks.com/books/${id}"/>`);
    expect(html).toContain(`<meta property="og:image" content="https://obscurabooks.com/covers/${COVER_SHA}.png"/>`);
  });

  it('a 300-character annotation is cut at a word boundary within 200 characters, with …', async () => {
    // 50 words «слово» joined by spaces, then a full stop: 300 characters. Character 200 falls
    // inside word 34, so the cut keeps 33 words (197 characters) and adds «…».
    const annotation = `${'слово '.repeat(49)}слово.`;
    expect([...annotation]).toHaveLength(300);
    const id = await publish(site, { annotation });
    const expected = `${'слово '.repeat(32)}слово…`;
    const { html } = await get(`/books/${id}`);
    expect(html).toContain(`<meta property="og:description" content="${expected}"/>`);
    expect(html).toContain(`<meta name="description" content="${expected}"/>`);
  });
});

describe('excerpt', () => {
  it('keeps a text of exactly 200 characters', () => {
    expect(excerpt('а'.repeat(200))).toBe('а'.repeat(200));
  });

  it('cuts 201 characters with no space to 199 and …', () => {
    expect(excerpt('а'.repeat(201))).toBe(`${'а'.repeat(199)}…`);
  });

  it('cuts 300 characters with no space to 199 and …', () => {
    expect(excerpt('а'.repeat(300))).toBe(`${'а'.repeat(199)}…`);
  });

  it('keeps the whole last word when a space follows it', () => {
    // 20 ten-character groups «абвгдежзи » (200 characters) then «ще»: character 200 is a space.
    expect(excerpt(`${'абвгдежзи '.repeat(20)}ще`)).toBe(`${'абвгдежзи '.repeat(19)}абвгдежзи…`);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(excerpt('😀'.repeat(201))).toBe(`${'😀'.repeat(199)}…`);
  });

  it('joins lines with a space and trims', () => {
    expect(excerpt('  Перший абзац.\n\nДругий.  ')).toBe('Перший абзац. Другий.');
  });

  it('an empty text stays empty', () => {
    expect(excerpt('')).toBe('');
  });
});

describe('escaping (focus 2)', () => {
  it('a title and annotation with markup come out escaped on the page and in Open Graph', async () => {
    const id = await publish(site, { title: '<script>alert(1)</script>', annotation: '"><img src=x>' });
    const { html } = await get(`/books/${id}`);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>');
    expect(html).toContain('<p>&quot;&gt;&lt;img src=x&gt;</p>');
    expect(html).toContain('<meta property="og:title" content="&lt;script&gt;alert(1)&lt;/script&gt;"/>');
    expect(html).toContain('<meta property="og:description" content="&quot;&gt;&lt;img src=x&gt;"/>');
    expect(html).toContain('alt="&lt;script&gt;alert(1)&lt;/script&gt;"');
  });
});
