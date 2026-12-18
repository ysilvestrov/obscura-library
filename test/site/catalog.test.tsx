import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { booksWord } from '../../src/site/catalog.js';
import { setAssetVersions } from '../../src/site/layout.js';
import { siteApp } from './app.js';
import { cardTitles, MADE_UP_VERSIONS, publish, unpublish, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
  // Made-up versions after siteApp set the real ones: the real ones are pinned in static.test.ts.
  setAssetVersions(MADE_UP_VERSIONS);
});
afterEach(() => site.close());

const get = async (url: string) => {
  const res = await site.app.request(url);
  return { status: res.status, type: res.headers.get('content-type'), html: await res.text() };
};

describe('GET / search (focus 1)', () => {
  it.each(['"', '*', '-', 'NEAR(', '((', 'a'.repeat(500), '   ', 'NEAR(відьма, місто)', 'відьма AND OR NOT'])(
    'q=%s answers 200',
    async (q) => {
      await publish(site, { title: 'Відьма' });
      const res = await get(`/?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      expect(res.type).toBe('text/html; charset=UTF-8');
    },
  );

  it('a query without words shows the whole catalogue', async () => {
    await publish(site, { title: 'Перша' });
    await publish(site, { title: 'Друга' });
    expect(cardTitles((await get('/?q=%22*-((')).html)).toEqual(['Друга', 'Перша']);
  });

  it('a prefix finds the book', async () => {
    await publish(site, { title: 'Відьма' });
    await publish(site, { title: 'Ліс' });
    expect(cardTitles((await get(`/?q=${encodeURIComponent('відь')}`)).html)).toEqual(['Відьма']);
  });

  it('two words find only the book with both', async () => {
    await publish(site, { title: 'Відьма', annotation: 'Прийшла в місто.' });
    await publish(site, { title: 'Відьма з гір', annotation: 'Жила в горах.' });
    await publish(site, { title: 'Місто', annotation: 'Сіре й тихе.' });
    expect(cardTitles((await get(`/?q=${encodeURIComponent('відьма місто')}`)).html)).toEqual(['Відьма']);
  });

  it('a query with no match shows the empty message', async () => {
    await publish(site, { title: 'Ліс' });
    const { status, html } = await get('/?q=zzz');
    expect(status).toBe(200);
    expect(cardTitles(html)).toEqual([]);
    expect(html).toContain('<p class="empty">Нічого не знайдено.</p>');
  });

  it('keeps the query in the search field, escaped', async () => {
    const { html } = await get(`/?q=${encodeURIComponent('"><b>')}`);
    expect(html).toContain('<input type="search" name="q" value="&quot;&gt;&lt;b&gt;"');
    expect(html).not.toContain('"><b>');
  });
});

describe('GET / pagination', () => {
  const publishMany = async (n: number) => {
    for (let i = 1; i <= n; i++) await publish(site, { title: `Книга ${i}` });
  };

  it('25 books: page 1 has 24 cards and a link to page 2', async () => {
    await publishMany(25);
    const { status, html } = await get('/');
    expect(status).toBe(200);
    expect(cardTitles(html)).toHaveLength(24);
    expect(cardTitles(html)[0]).toBe('Книга 25');
    expect(cardTitles(html)[23]).toBe('Книга 2');
    expect(html).toContain('<a href="/?page=2" rel="next">Наступна →</a>');
    expect(html).not.toContain('Попередня');
  });

  it('25 books: page 2 has the oldest book and a link back', async () => {
    await publishMany(25);
    const { status, html } = await get('/?page=2');
    expect(status).toBe(200);
    expect(cardTitles(html)).toEqual(['Книга 1']);
    expect(html).toContain('<a href="/" rel="prev">← Попередня</a>');
    expect(html).not.toContain('Наступна');
  });

  it('25 books: page 3 is 404', async () => {
    await publishMany(25);
    const { status, html } = await get('/?page=3');
    expect(status).toBe(404);
    expect(html).toContain('<h1>Сторінку не знайдено</h1>');
  });

  it('a huge page number is 404, not 500', async () => {
    await publishMany(1);
    expect((await get('/?page=99999999999999999999')).status).toBe(404);
  });

  it.each(['0', '-1', '1.5', 'abc', '', '1e1', '01'])('page=%s is 400', async (page) => {
    const { status, type, html } = await get(`/?page=${page}`);
    expect(status).toBe(400);
    expect(type).toBe('text/html; charset=UTF-8');
    expect(html).toContain('<h1>Некоректний запит</h1>');
  });

  it('an empty library answers page 1 and page 2 with an empty catalogue', async () => {
    expect((await get('/')).status).toBe(200);
    expect((await get('/?page=2')).status).toBe(200);
    expect((await get('/')).html).toContain('<p class="empty">Нічого не знайдено.</p>');
  });

  it('pager links keep the active filters', async () => {
    for (let i = 1; i <= 25; i++) await publish(site, { title: `Книга ${i}`, age_rating: '18+' });
    const { html } = await get('/?age=18%2B&q=%D0%BA%D0%BD%D0%B8%D0%B3%D0%B0');
    expect(html).toContain('<a href="/?q=%D0%BA%D0%BD%D0%B8%D0%B3%D0%B0&amp;age=18%2B&amp;page=2" rel="next">Наступна →</a>');
  });
});

describe('GET / filters', () => {
  const library = async () => {
    await publish(site, { title: 'Нуль', age_rating: '0+', ai_involvement: 'manual' });
    await publish(site, { title: 'Шістнадцять', age_rating: '16+', ai_involvement: 'generated' });
    await publish(site, { title: 'Вісімнадцять', age_rating: '18+', ai_involvement: 'assisted' });
    await publish(site, { title: 'Правлене', age_rating: '16+', ai_involvement: 'ai_edited' });
  };

  it('age=18+ shows only 18+ books and keeps the choice selected', async () => {
    await library();
    const { html } = await get('/?age=18%2B');
    expect(cardTitles(html)).toEqual(['Вісімнадцять']);
    expect(html).toContain('<option value="18+" selected="">18+</option>');
  });

  it('ai=generated shows only generated books', async () => {
    await library();
    expect(cardTitles((await get('/?ai=generated')).html)).toEqual(['Шістнадцять']);
  });

  it('ai=ai_edited shows only books with human edits and keeps the choice selected', async () => {
    await library();
    const { html } = await get('/?ai=ai_edited');
    expect(cardTitles(html)).toEqual(['Правлене']);
    expect(html).toContain('<option value="ai_edited" selected="">ШІ з правками людини</option>');
  });

  it('unknown age and ai values are ignored', async () => {
    await library();
    expect(cardTitles((await get('/?age=99')).html)).toEqual(['Правлене', 'Вісімнадцять', 'Шістнадцять', 'Нуль']);
    expect(cardTitles((await get('/?ai=robot')).html)).toEqual(['Правлене', 'Вісімнадцять', 'Шістнадцять', 'Нуль']);
    expect(cardTitles((await get('/?ai=ai-edited')).html)).toEqual(['Правлене', 'Вісімнадцять', 'Шістнадцять', 'Нуль']);
  });

  it('an empty submitted form shows every book', async () => {
    await library();
    expect(cardTitles((await get('/?author=&genre=&age=&ai=&q=')).html)).toEqual([
      'Правлене',
      'Вісімнадцять',
      'Шістнадцять',
      'Нуль',
    ]);
  });

  it('author and genre filter by slug and code; an unknown one gives an empty list', async () => {
    await publish(site, {
      title: 'А',
      authors: [{ display_name: 'Ярема Бук' }],
      genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }],
    });
    await publish(site, { title: 'Б', authors: [{ display_name: 'Андрій Ліс' }] });
    expect(cardTitles((await get('/?author=yarema-buk')).html)).toEqual(['А']);
    expect(cardTitles((await get('/?genre=horror')).html)).toEqual(['А']);
    const unknown = await get('/?author=nobody');
    expect(unknown.status).toBe(200);
    expect(cardTitles(unknown.html)).toEqual([]);
    const unknownGenre = await get('/?genre=nope');
    expect(unknownGenre.status).toBe(200);
    expect(cardTitles(unknownGenre.html)).toEqual([]);
    expect(unknownGenre.html).toContain('<p class="empty">Нічого не знайдено.</p>');
  });

  it('the form has search, author, genre, age and AI fields', async () => {
    await publish(site, {
      authors: [{ display_name: 'Ярема Бук' }],
      genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }],
    });
    const { html } = await get('/');
    expect(html).toContain('<form class="filters" method="get" action="/">');
    expect(html).toContain('<option value="yarema-buk">Ярема Бук</option>');
    expect(html).toContain('<option value="horror">Жахи</option>');
    expect(html).toContain('<option value="16+">16+</option>');
    expect(html).toContain(
      '<select name="ai"><option value="">Будь-яка</option><option value="manual">Власноруч</option>' +
        '<option value="assisted">З допомогою ШІ</option><option value="ai_edited">ШІ з правками людини</option>' +
        '<option value="generated">Згенеровано ШІ</option><option value="unknown">Невідомо</option></select>',
    );
  });
});

describe('GET / indexing', () => {
  const NOINDEX = '<meta name="robots" content="noindex"/>';

  it('the bare catalogue, an empty form and ignored values are indexable', async () => {
    await publish(site);
    expect((await get('/')).html).not.toContain(NOINDEX);
    expect((await get('/?q=&author=&series=&genre=&age=&ai=')).html).not.toContain(NOINDEX);
    expect((await get('/?age=21%2B&ai=robot&page=1')).html).not.toContain(NOINDEX);
  });

  it.each([
    '/?q=x',
    '/?author=nobody',
    '/?series=nothing',
    '/?genre=thriller',
    `/?age=${encodeURIComponent('18+')}`,
    '/?ai=manual',
  ])('%s is noindex', async (url) => {
    await publish(site);
    expect((await get(url)).html).toContain(NOINDEX);
  });

  it('page 2 is noindex', async () => {
    for (let i = 0; i < 25; i++) await publish(site);
    const res = await get('/?page=2');
    expect(res.status).toBe(200);
    expect(res.html).toContain(NOINDEX);
  });
});

describe('book cards', () => {
  it('an 18+ card shows the 18+ badge and the AI statement as an icon with the text as its hint', async () => {
    const id = await publish(site, { title: 'Ніч', age_rating: '18+', ai_involvement: 'ai_edited' });
    const { html } = await get('/');
    expect(html).toContain(
      '<p class="meta card-marks"><span class="badge">18+</span> <img class="ai-icon" src="/static/ai-ai-edited.png?v=333333333333" width="32" height="32" ' +
        'alt="Участь ШІ (за словами автора): ШІ з правками людини" title="Участь ШІ (за словами автора): ШІ з правками людини"/></p>',
    );
    expect(html).toContain(`<h3 class="card-title"><a href="/books/${id}">Ніч</a></h3>`);
  });

  it('authors link to their pages in manifest order', async () => {
    await publish(site, { authors: [{ display_name: 'Ярема Бук' }, { display_name: 'Андрій Ліс' }] });
    const { html } = await get('/');
    expect(html).toContain(
      '<p class="meta"><a href="/authors/yarema-buk">Ярема Бук</a>, <a href="/authors/andrii-lis">Андрій Ліс</a></p>',
    );
  });

  it('a title with markup comes out escaped', async () => {
    await publish(site, { title: '<script>alert(1)</script>' });
    const { html } = await get('/');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });
});

describe('authors', () => {
  it('/authors lists authors with book counts; after both books go, the author is gone and 404', async () => {
    const a = await publish(site, { authors: [{ display_name: 'Ярема Бук' }] });
    const b = await publish(site, { authors: [{ display_name: 'Ярема Бук' }] });
    await publish(site, { authors: [{ display_name: 'Андрій Ліс' }] });
    const before = await get('/authors');
    expect(before.status).toBe(200);
    expect(before.html).toContain('<li><a href="/authors/yarema-buk">Ярема Бук</a> <span class="meta">2 книжки</span></li>');
    expect(before.html).toContain('<li><a href="/authors/andrii-lis">Андрій Ліс</a> <span class="meta">1 книжка</span></li>');
    expect((await get('/authors/yarema-buk')).status).toBe(200);

    await unpublish(site, a);
    await unpublish(site, b);
    const after = await get('/authors');
    expect(after.html).not.toContain('Ярема Бук');
    expect(after.html).toContain('<a href="/authors/andrii-lis">Андрій Ліс</a>');
    expect((await get('/authors/yarema-buk')).status).toBe(404);
  });

  it('the count word agrees with 5 books', async () => {
    for (let i = 0; i < 5; i++) await publish(site, { authors: [{ display_name: 'Ярема Бук' }] });
    expect((await get('/authors')).html).toContain('<span class="meta">5 книжок</span>');
  });

  it('/authors/:slug shows the author name and only their books', async () => {
    await publish(site, { title: 'Його', authors: [{ display_name: 'Ярема Бук' }] });
    await publish(site, { title: 'Чужа', authors: [{ display_name: 'Андрій Ліс' }] });
    const { status, html } = await get('/authors/yarema-buk');
    expect(status).toBe(200);
    expect(html).toContain('<h1>Ярема Бук</h1>');
    expect(cardTitles(html)).toEqual(['Його']);
  });

  it('an unknown author is 404', async () => {
    const { status, html } = await get('/authors/nobody');
    expect(status).toBe(404);
    expect(html).toContain('<h1>Сторінку не знайдено</h1>');
  });

  it('an empty library lists no authors', async () => {
    const { status, html } = await get('/authors');
    expect(status).toBe(200);
    expect(html).toContain('<p class="empty">Поки що немає жодного автора.</p>');
  });
});

describe('genres', () => {
  it('/genres/:code shows the label and only books of the genre', async () => {
    await publish(site, { title: 'Страшна', genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    await publish(site, { title: 'Ніжна', genres: [{ code: 'romance', label_uk: 'Романтика', label_en: 'Romance' }] });
    const { status, html } = await get('/genres/horror');
    expect(status).toBe(200);
    expect(html).toContain('<h1>Жахи</h1>');
    expect(cardTitles(html)).toEqual(['Страшна']);
  });

  it('a genre link is URI-encoded and leads to its page', async () => {
    await publish(site, { title: 'Темна', genres: [{ code: 'dark fantasy/х', label_uk: 'Темне фентезі', label_en: 'Dark' }] });
    const { html } = await get('/');
    expect(html).toContain('<a href="/genres/dark%20fantasy%2F%D1%85">Темне фентезі</a>');
    const page = await get('/genres/dark%20fantasy%2F%D1%85');
    expect(page.status).toBe(200);
    expect(cardTitles(page.html)).toEqual(['Темна']);
  });

  it('a genre without books is 404', async () => {
    const id = await publish(site, { genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    await unpublish(site, id);
    expect((await get('/genres/horror')).status).toBe(404);
    expect((await get('/genres/nothing')).status).toBe(404);
  });
});

describe('author and genre pages: pagination', () => {
  const publishMany = async (n: number) => {
    for (let i = 1; i <= n; i++) {
      await publish(site, {
        title: `Книга ${i}`,
        authors: [{ display_name: 'Ярема Бук' }],
        genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }],
      });
    }
  };

  it.each(['/authors/yarema-buk', '/genres/horror'])('%s: 25 books are two pages, page 3 is 404, page=0 is 400', async (base) => {
    await publishMany(25);
    const first = await get(base);
    expect(cardTitles(first.html).length).toBe(24);
    expect(first.html).toContain(`<a href="${base}?page=2" rel="next">Наступна →</a>`);
    const second = await get(`${base}?page=2`);
    expect(second.status).toBe(200);
    expect(cardTitles(second.html)).toEqual(['Книга 1']);
    expect((await get(`${base}?page=3`)).status).toBe(404);
    expect((await get(`${base}?page=0`)).status).toBe(400);
  });
});

describe('the «Жанри» links on /', () => {
  it('list every genre with books, by label', async () => {
    await publish(site, {
      genres: [
        { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' },
        { code: 'horror', label_uk: 'Жахи', label_en: 'Horror' },
      ],
    });
    expect((await get('/')).html).toContain(
      '<section><h2>Жанри</h2><ul class="links"><li><a href="/genres/horror">Жахи</a></li>' +
        '<li><a href="/genres/thriller">Трилер</a></li></ul></section>',
    );
  });

  it('are absent from an empty library', async () => {
    expect((await get('/')).html).not.toContain('<h2>Жанри</h2>');
  });
});

describe('booksWord', () => {
  it.each([
    [0, 'книжок'],
    [1, 'книжка'],
    [2, 'книжки'],
    [4, 'книжки'],
    [5, 'книжок'],
    [11, 'книжок'],
    [12, 'книжок'],
    [14, 'книжок'],
    [21, 'книжка'],
    [22, 'книжки'],
    [111, 'книжок'],
    [112, 'книжок'],
    [122, 'книжки'],
  ])('%i %s', (n, word) => {
    expect(booksWord(n)).toBe(word);
  });
});
