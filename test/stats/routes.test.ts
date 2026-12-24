import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PUBLISH_TOKEN, siteApp } from '../site/app.js';
import { publish, republish, type Site, unpublish } from '../site/fixtures.js';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const C = '00000000-0000-4000-8000-0000000000c3';
const ZERO = { book: 0, chapter: 0, epub: 0, pdf: 0 };

let site: Site;
beforeEach(() => {
  site = siteApp();
  // The first counting day is the day migration 3 was applied; the test pins it.
  site.db.exec("update schema_migrations set applied_at = '2026-12-20T09:00:00.000Z' where version = 3");
  site.tick(Date.parse('2026-12-24T12:00:00.000Z'));
});
afterEach(() => site.close());

const auth = { authorization: `Bearer ${PUBLISH_TOKEN}` };
const get = async (path: string, headers: Record<string, string> = auth) => {
  const res = await site.app.request(path, { headers });
  return { status: res.status, headers: res.headers, json: (await res.json()) as any };
};

type Row = [day: string, id: string, event: string, section: number, via: string, source: string, campaign: string, n: number];
const seed = (...rows: Row[]) => {
  const add = site.db.prepare('insert into daily_counts values (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const r of rows) add.run(...r);
};

const sections = (...titles: string[]) => [
  { sections: titles.map((title) => ({ title, paragraphs: [[{ text: 'Текст.' }]] })) },
];

describe('GET /api/stats', () => {
  it('sums the library by day, book and source', async () => {
    await publish(site, { title: 'Альфа' }, {}, A);
    await publish(site, { title: 'Бета' }, {}, B);
    seed(
      ['2026-12-21', A, 'book', 0, 'utm', 'x', 'post', 3],
      ['2026-12-21', A, 'chapter', 1, 'utm', 'x', 'post', 2],
      ['2026-12-22', A, 'chapter', 2, 'site', '', '', 4],
      ['2026-12-22', C, 'epub', 0, 'direct', '', '', 1],
      ['2026-12-22', C, 'pdf', 0, 'ref', 'example.com', '', 1],
    );
    const res = await get('/api/stats');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.json).toEqual({
      schema: 1,
      since: '2026-12-20',
      from: '2026-12-20',
      to: '2026-12-24',
      totals: { book: 3, chapter: 6, epub: 1, pdf: 1 },
      days: [
        { day: '2026-12-21', book: 3, chapter: 2, epub: 0, pdf: 0 },
        { day: '2026-12-22', book: 0, chapter: 4, epub: 1, pdf: 1 },
      ],
      books: [
        { edition_id: A, title: 'Альфа', book: 3, chapter: 6, epub: 0, pdf: 0 },
        { edition_id: C, title: null, ...ZERO, epub: 1, pdf: 1 },
        { edition_id: B, title: 'Бета', ...ZERO },
      ],
      sources: [
        { via: 'utm', source: 'x', campaign: 'post', book: 3, chapter: 2, epub: 0, pdf: 0 },
        { via: 'site', source: '', campaign: '', ...ZERO, chapter: 4 },
        { via: 'direct', source: '', campaign: '', ...ZERO, epub: 1 },
        { via: 'ref', source: 'example.com', campaign: '', ...ZERO, pdf: 1 },
      ],
      sources_omitted: 0,
    });
  });

  it('orders books with equal sums by edition id', async () => {
    await publish(site, {}, {}, B);
    await publish(site, {}, {}, A);
    const { json } = await get('/api/stats');
    expect(json.books.map((b: { edition_id: string }) => b.edition_id)).toEqual([A, B]);
  });

  it('an empty library is all zeros', async () => {
    expect((await get('/api/stats')).json).toMatchObject({
      totals: ZERO,
      days: [],
      books: [],
      sources: [],
      sources_omitted: 0,
    });
  });

  it('counts both ends of the range and nothing outside', async () => {
    seed(
      ['2026-12-20', A, 'book', 0, 'direct', '', '', 1],
      ['2026-12-21', A, 'book', 0, 'direct', '', '', 10],
      ['2026-12-22', A, 'book', 0, 'direct', '', '', 100],
      ['2026-12-23', A, 'book', 0, 'direct', '', '', 1000],
    );
    const { json } = await get('/api/stats?from=2026-12-21&to=2026-12-22');
    expect(json).toMatchObject({ from: '2026-12-21', to: '2026-12-22', totals: { ...ZERO, book: 110 } });
  });

  it('gives the 100 largest sources and says how many are left out', async () => {
    seed(...Array.from({ length: 103 }, (_, i): Row => ['2026-12-21', A, 'book', 0, 'utm', `s${i}`, '', i + 1]));
    const { json } = await get('/api/stats');
    expect(json.sources).toEqual(
      Array.from({ length: 100 }, (_, k) => ({ via: 'utm', source: `s${102 - k}`, campaign: '', ...ZERO, book: 103 - k })),
    );
    expect(json.sources_omitted).toBe(3);
  });
});

describe('GET /api/stats/:id', () => {
  it('gives one book: its days, every chapter and its sources', async () => {
    await publish(site, { title: 'Альфа', parts: sections('Перша', 'Друга') }, {}, A);
    seed(
      ['2026-12-21', A, 'chapter', 2, 'utm', 'x', '', 5],
      ['2026-12-21', A, 'chapter', 7, 'direct', '', '', 1],
      ['2026-12-21', A, 'epub', 0, 'direct', '', '', 1],
      ['2026-12-21', B, 'book', 0, 'direct', '', '', 9],
    );
    expect((await get(`/api/stats/${A.toUpperCase()}`)).json).toEqual({
      schema: 1,
      since: '2026-12-20',
      from: '2026-12-20',
      to: '2026-12-24',
      edition_id: A,
      title: 'Альфа',
      totals: { book: 0, chapter: 6, epub: 1, pdf: 0 },
      days: [{ day: '2026-12-21', book: 0, chapter: 6, epub: 1, pdf: 0 }],
      chapters: [
        { n: 1, title: 'Перша', count: 0 },
        { n: 2, title: 'Друга', count: 5 },
        { n: 7, title: null, count: 1 },
      ],
      sources: [
        { via: 'utm', source: 'x', campaign: '', ...ZERO, chapter: 5 },
        { via: 'direct', source: '', campaign: '', ...ZERO, chapter: 1, epub: 1 },
      ],
      sources_omitted: 0,
    });
  });

  it('a book taken down keeps its counters without a title', async () => {
    await publish(site, { parts: sections('Перша') }, {}, A);
    seed(['2026-12-21', A, 'chapter', 1, 'direct', '', '', 2]);
    await unpublish(site, A);
    expect((await get(`/api/stats/${A}`)).json).toMatchObject({
      title: null,
      totals: { ...ZERO, chapter: 2 },
      chapters: [{ n: 1, title: null, count: 2 }],
    });
  });

  it('a book never seen is all zeros', async () => {
    const { status, json } = await get(`/api/stats/${C}`);
    expect(status).toBe(200);
    expect(json).toMatchObject({ title: null, totals: ZERO, days: [], chapters: [], sources: [] });
  });

  it('an id that is not a UUID is 400', async () => {
    expect(await get('/api/stats/abc')).toMatchObject({ status: 400, json: { error: 'edition_id' } });
  });
});

describe('the range', () => {
  it.each([
    ['another format', 'from=21.12.2026'],
    ['a day that does not exist', 'from=2026-02-30'],
    ['an empty value', 'to='],
    ['from after to', 'from=2026-12-23&to=2026-12-22'],
    ['an end before the first counting day', 'to=2026-12-19'],
  ])('%s is 400', async (_name, query) => {
    expect(await get(`/api/stats?${query}`)).toMatchObject({ status: 400, json: { error: 'range' } });
    expect(await get(`/api/stats/${A}?${query}`)).toMatchObject({ status: 400, json: { error: 'range' } });
  });
});

describe('the token and the limits', () => {
  it('a missing or wrong token is 401 and gives nothing', async () => {
    expect(await get('/api/stats', {})).toMatchObject({ status: 401, json: { error: 'unauthorized' } });
    expect(await get(`/api/stats/${A}`, { authorization: 'Bearer x' })).toMatchObject({
      status: 401,
      json: { error: 'unauthorized' },
    });
  });

  it('wrong tokens share one window with publishing', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await get('/api/stats', {})).status);
    expect(statuses).toEqual(Array(10).fill(401));
    const res = await site.app.request(`/api/books/${A}`, { method: 'DELETE' });
    expect(res.status).toBe(429);
    expect((await get('/api/stats')).status).toBe(200);
  });

  it('the 61st read of a minute is 429 and publishing still works', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 60; i++) statuses.push((await get('/api/stats')).status);
    expect(statuses).toEqual(Array(60).fill(200));
    const refused = await get(`/api/stats/${A}`);
    expect(refused).toMatchObject({ status: 429, json: { error: 'rate_limited' } });
    expect(refused.headers.get('retry-after')).toBe('60');
    const res = await site.app.request(`/api/books/${A}`, { method: 'DELETE', headers: auth });
    expect(res.status).toBe(404);
  });

  it('spent publishing requests do not stop a read', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await site.app.request(`/api/books/${A}`, { method: 'DELETE', headers: auth })).status);
    }
    expect(statuses).toEqual([...Array(10).fill(404), 429]);
    expect((await get('/api/stats')).status).toBe(200);
  });
});

describe('a chapter renamed by a new version', () => {
  it('shows the title of the current version under the same number', async () => {
    await publish(site, { parts: sections('Стара') }, {}, A);
    seed(['2026-12-21', A, 'chapter', 1, 'direct', '', '', 2]);
    await republish(site, A, { parts: sections('Нова') });
    expect((await get(`/api/stats/${A}`)).json.chapters).toEqual([{ n: 1, title: 'Нова', count: 2 }]);
  });
});
