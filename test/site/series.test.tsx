import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSeries, listBooks, listSeries } from '../../src/site/queries.js';
import { syncSeries } from '../../src/storage/series.js';
import { siteApp } from './app.js';
import { COVER_SHA, cardTitles, publish, unpublish, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const get = async (url: string) => {
  const res = await site.app.request(url);
  return { status: res.status, html: await res.text() };
};

const WITCHES = 'Відьми Міста';
// seriesSlug(WITCHES), written by hand by KMU-2010.
const SLUG = 'vidmy-mista';

describe('rollback during series (focus 6)', () => {
  it('a book written by the previous release shows up after syncSeries', async () => {
    const id = await publish(site, { title: 'Тиха ніч', cycle_title: WITCHES, cycle_number: 1 });
    // The previous release writes neither cycle_slug nor a series_search row.
    site.db.exec('update books set cycle_slug = null');
    site.db.exec('delete from series_search');
    expect((await get(`/series/${SLUG}`)).status).toBe(404);
    expect(cardTitles((await get(`/?q=${encodeURIComponent('міста')}`)).html)).toEqual([]);

    expect(syncSeries(site.db)).toEqual({ updated: 1 });

    expect(getSeries(site.db, SLUG)?.books.map((b) => b.editionId)).toEqual([id]);
    const page = await get(`/series/${SLUG}`);
    expect(page.status).toBe(200);
    expect(cardTitles(page.html)).toEqual(['Тиха ніч']);
    expect(cardTitles((await get(`/?q=${encodeURIComponent('міста')}`)).html)).toEqual(['Тиха ніч']);
  });
});

describe('GET /series/:slug', () => {
  it('lists the books by number, a book without a number last', async () => {
    await publish(site, { title: 'Друга', cycle_title: WITCHES, cycle_number: 2 });
    await publish(site, { title: 'Перша', cycle_title: WITCHES, cycle_number: 1 });
    await publish(site, { title: 'Окрема', cycle_title: WITCHES });
    const { status, html } = await get(`/series/${SLUG}`);
    expect(status).toBe(200);
    expect(html).toContain('<h1>Відьми Міста</h1>');
    expect(cardTitles(html)).toEqual(['Перша', 'Друга', 'Окрема']);
    expect(html).toContain('<p class="meta">Книга 1</p>');
    expect(html).toContain('<p class="meta">Книга 2</p>');
    expect(html.match(/<p class="meta">Книга /g)).toHaveLength(2);
    expect(html).not.toContain('Серія:');
  });

  it('books without a number go by publication date', async () => {
    await publish(site, { title: 'Раніша', cycle_title: WITCHES });
    await publish(site, { title: 'Пізніша', cycle_title: WITCHES });
    expect(cardTitles((await get(`/series/${SLUG}`)).html)).toEqual(['Раніша', 'Пізніша']);
  });

  it('an unknown slug is 404', async () => {
    await publish(site, { cycle_title: WITCHES });
    const { status, html } = await get('/series/nope');
    expect(status).toBe(404);
    expect(html).toContain('Сторінку не знайдено');
  });

  it('after all its books are taken down the series is gone', async () => {
    const a = await publish(site, { title: 'А', cycle_title: WITCHES, cycle_number: 1 });
    const b = await publish(site, { title: 'Б', cycle_title: WITCHES, cycle_number: 2 });
    await publish(site, { title: 'Інша', cycle_title: 'Ліси' });
    await unpublish(site, a);
    await unpublish(site, b);
    expect((await get(`/series/${SLUG}`)).status).toBe(404);
    const list = await get('/series');
    expect(list.html).not.toContain(SLUG);
    expect(list.html).toContain('<a href="/series/lisy">Ліси</a>');
  });
});

describe('GET /series', () => {
  it('lists series with authors and the number of books', async () => {
    await publish(site, { cycle_title: WITCHES, authors: [{ display_name: 'Ярема Бук' }] });
    await publish(site, { cycle_title: WITCHES, authors: [{ display_name: 'Андрій Ліс' }, { display_name: 'Ярема Бук' }] });
    await publish(site, { cycle_title: 'Ліси', authors: [{ display_name: 'Андрій Ліс' }] });
    await publish(site, { title: 'Без серії' });
    const { status, html } = await get('/series');
    expect(status).toBe(200);
    expect(html).toContain('<h1>Серії</h1>');
    expect(html).toContain(
      '<li><a href="/series/vidmy-mista">Відьми Міста</a> <span class="meta">Ярема Бук, Андрій Ліс · 2 книжки</span></li>',
    );
    expect(html).toContain('<li><a href="/series/lisy">Ліси</a> <span class="meta">Андрій Ліс · 1 книжка</span></li>');
    expect([...html.matchAll(/href="\/series\/([^"]+)"/g)].map((m) => m[1])).toEqual(['vidmy-mista', 'lisy']);
  });

  it('an empty library says there are no series', async () => {
    await publish(site, { title: 'Без серії' });
    const { status, html } = await get('/series');
    expect(status).toBe(200);
    expect(html).toContain('<p class="empty">Поки що немає жодної серії.</p>');
  });
});

describe('catalogue and series', () => {
  it('?series= shows only the books of the series', async () => {
    await publish(site, { title: 'А', cycle_title: WITCHES, cycle_number: 1 });
    await publish(site, { title: 'Б', cycle_title: 'Ліси' });
    await publish(site, { title: 'В' });
    expect(cardTitles((await get(`/?series=${SLUG}`)).html)).toEqual(['А']);
  });

  it('an unknown ?series= gives an empty list', async () => {
    await publish(site, { title: 'А', cycle_title: WITCHES });
    const { status, html } = await get('/?series=nope');
    expect(status).toBe(200);
    expect(cardTitles(html)).toEqual([]);
  });

  it('q finds a book by a word only its series title has', async () => {
    await publish(site, { title: 'Тиха ніч', cycle_title: WITCHES });
    await publish(site, { title: 'Ліс' });
    expect(cardTitles((await get(`/?q=${encodeURIComponent('міста')}`)).html)).toEqual(['Тиха ніч']);
  });

  it('q puts text hits by rank first, then series-only hits by newest', async () => {
    await publish(site, { title: 'Серія стара', cycle_title: 'Ворона' });
    await publish(site, {
      title: 'Тиша',
      parts: [{ sections: [{ title: 'Р', paragraphs: [[{ text: 'Десь далеко жила ворона серед поля й лісу.' }]] }] }],
    });
    await publish(site, { title: 'Ворона' });
    await publish(site, { title: 'Серія нова', cycle_title: 'Ворона' });
    const r = listBooks(site.db, { q: 'ворона', page: 1 });
    expect(r.total).toBe(4);
    expect(r.items.map((b) => b.title)).toEqual(['Ворона', 'Тиша', 'Серія нова', 'Серія стара']);
  });

  it('q and ?series= combine', async () => {
    await publish(site, { title: 'Ніч', cycle_title: WITCHES });
    await publish(site, { title: 'Ніч', cycle_title: 'Ліси' });
    const r = listBooks(site.db, { q: 'ніч', series: SLUG, page: 1 });
    expect(r.total).toBe(1);
    expect(r.items.map((b) => b.series)).toEqual([{ slug: SLUG, title: WITCHES, number: null }]);
  });

  it('the card names the series with its number and links to it', async () => {
    await publish(site, { title: 'А', cycle_title: WITCHES, cycle_number: 2 });
    await publish(site, { title: 'Б', cycle_title: 'Ліси' });
    const { html } = await get('/');
    expect(html).toContain('<p class="meta">Серія: <a href="/series/vidmy-mista">Відьми Міста</a>, книга 2</p>');
    expect(html).toContain('<p class="meta">Серія: <a href="/series/lisy">Ліси</a></p>');
  });

  it('a card without a series has no series line', async () => {
    await publish(site, { title: 'А' });
    expect((await get('/')).html).not.toContain('Серія:');
  });

  it('the cover links to the book page and stays out of the tab order', async () => {
    const id = await publish(site, { title: 'А' });
    expect((await get('/')).html).toContain(
      `<a href="/books/${id}" tabindex="-1" aria-hidden="true"><img class="card-cover" src="/covers/${COVER_SHA}.png" alt="" loading="lazy"/></a>`,
    );
  });

  it('the filter form has a series select with the chosen series selected', async () => {
    await publish(site, { cycle_title: WITCHES });
    await publish(site, { cycle_title: 'Ліси' });
    const { html } = await get(`/?series=${SLUG}`);
    expect(html).toContain(
      '<select name="series"><option value="">Усі</option><option value="vidmy-mista" selected="">Відьми Міста</option><option value="lisy">Ліси</option></select>',
    );
  });

  it('pager links keep the series', async () => {
    for (let i = 1; i <= 25; i++) await publish(site, { title: `Книга ${i}`, cycle_title: WITCHES });
    expect((await get(`/?series=${SLUG}`)).html).toContain(
      '<a href="/?series=vidmy-mista&amp;page=2" rel="next">Наступна →</a>',
    );
  });
});

describe('escaping (focus 2)', () => {
  it('a series title with markup is escaped on /series, the series page and the card', async () => {
    await publish(site, { title: 'А', cycle_title: '<i>x</i>', cycle_number: 1 });
    const list = await get('/series');
    expect(list.html).toContain('<a href="/series/i-x-i">&lt;i&gt;x&lt;/i&gt;</a>');
    const page = await get('/series/i-x-i');
    expect(page.html).toContain('<h1>&lt;i&gt;x&lt;/i&gt;</h1>');
    const catalogue = await get('/');
    expect(catalogue.html).toContain('<p class="meta">Серія: <a href="/series/i-x-i">&lt;i&gt;x&lt;/i&gt;</a>, книга 1</p>');
    expect(list.html).not.toContain('<i>x</i>');
    expect(page.html).not.toContain('<i>x</i>');
    expect(catalogue.html).not.toContain('<i>x</i>');
  });
});

describe('listSeries and getSeries', () => {
  it('the title comes from the earliest book; authors in order of first appearance', async () => {
    await publish(site, { cycle_title: 'Відьми міста', authors: [{ display_name: 'Ярема Бук' }] });
    await publish(site, {
      cycle_title: WITCHES,
      authors: [{ display_name: 'Андрій Ліс' }, { display_name: 'Ярема Бук' }, { display_name: 'Іван Сон' }],
    });
    expect(listSeries(site.db)).toEqual([
      {
        slug: SLUG,
        title: 'Відьми міста',
        authors: [
          { slug: 'yarema-buk', name: 'Ярема Бук' },
          { slug: 'andrii-lis', name: 'Андрій Ліс' },
          { slug: 'ivan-son', name: 'Іван Сон' },
        ],
        books: 2,
      },
    ]);
    expect(getSeries(site.db, SLUG)?.title).toBe('Відьми міста');
  });

  it('a card and a book page name the series by its earliest book, as /series does', async () => {
    await publish(site, { title: 'Перша', cycle_title: 'Відьми міста' });
    const later = await publish(site, { title: 'Друга', cycle_title: WITCHES, cycle_number: 2 });
    const [card] = listBooks(site.db, { page: 1 }).items;
    expect(card?.series).toEqual({ slug: SLUG, title: 'Відьми міста', number: 2 });
    expect((await get('/')).html).toContain(`Серія: <a href="/series/${SLUG}">Відьми міста</a>`);
    expect((await get(`/books/${later}`)).html).toContain(`Серія: <a href="/series/${SLUG}">Відьми міста</a>, книга 2`);
    expect((await get('/')).html).not.toContain(WITCHES);
  });

  it('getSeries gives the cards with their numbers', async () => {
    const id = await publish(site, {
      title: 'Книга',
      cycle_title: WITCHES,
      cycle_number: 3,
      authors: [{ display_name: 'Ярема Бук' }],
      age_rating: '0+',
      ai_involvement: 'manual',
    });
    expect(getSeries(site.db, SLUG)).toEqual({
      slug: SLUG,
      title: WITCHES,
      books: [
        {
          editionId: id,
          title: 'Книга',
          authors: [{ slug: 'yarema-buk', name: 'Ярема Бук' }],
          ageRating: '0+',
          aiInvolvement: 'manual',
          coverUrl: `/covers/${COVER_SHA}.png`,
          series: { slug: SLUG, title: WITCHES, number: 3 },
          number: 3,
        },
      ],
    });
  });

  it('series sort by title in Ukrainian order; an empty library has none', async () => {
    expect(listSeries(site.db)).toEqual([]);
    expect(getSeries(site.db, SLUG)).toBe(null);
    await publish(site, { cycle_title: 'Яблука' });
    await publish(site, { cycle_title: 'Іскри' });
    await publish(site, { cycle_title: 'Айстри' });
    expect(listSeries(site.db).map((s) => s.title)).toEqual(['Айстри', 'Іскри', 'Яблука']);
  });
});

describe('series title is trimmed', () => {
  it('a title with spaces around it is stored and shown without them', async () => {
    const id = await publish(site, { title: 'А', cycle_title: ' Відьми Міста ', cycle_number: 1 });
    expect(site.db.prepare('select cycle_title from books where edition_id = ?').get(id)?.cycle_title).toBe(
      'Відьми Міста',
    );
    expect((await get('/series')).html).toContain('<a href="/series/vidmy-mista">Відьми Міста</a>');
    expect((await get(`/series/${SLUG}`)).html).toContain('<h1>Відьми Міста</h1>');
    expect((await get('/')).html).toContain(
      '<p class="meta">Серія: <a href="/series/vidmy-mista">Відьми Міста</a>, книга 1</p>',
    );
  });

  it('an untrimmed title written by the previous release is shown trimmed', async () => {
    await publish(site, { title: 'А', cycle_title: WITCHES });
    site.db.exec(`update books set cycle_title = '  Відьми Міста  '`);
    expect((await get('/series')).html).toContain('<a href="/series/vidmy-mista">Відьми Міста</a>');
    expect((await get(`/series/${SLUG}`)).html).toContain('<h1>Відьми Міста</h1>');
    expect((await get('/')).html).toContain('<p class="meta">Серія: <a href="/series/vidmy-mista">Відьми Міста</a></p>');
  });
});
