import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { createCountVisit } from '../../src/site/visit.js';
import { openDb } from '../../src/storage/db.js';
import { ENV, siteApp } from './app.js';
import { COOKIE_18, EPUB, publish, republish, sha, type Site, unpublish } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const LABELS = '?utm_source=facebook&utm_campaign=rizdvo';
const HTML_LABELS = '?utm_source=facebook&amp;utm_campaign=rizdvo';

// A reader's request; the body is read, so no file stays open (Windows cannot remove an open file).
const open = async (url: string, headers: Record<string, string> = {}, method = 'GET') => {
  const res = await site.app.request(url, { method, headers: { 'user-agent': CHROME, ...headers } });
  return { status: res.status, headers: res.headers, body: await res.text() };
};

const counts = () =>
  site.db
    .prepare('select event, section, via, source, campaign, n from daily_counts order by event, section, via')
    .all()
    .map((r) => Object.values(r).join('|'));

const TWO = [
  { sections: ['Перший', 'Другий'].map((title) => ({ title, paragraphs: [[{ text: 'Текст.' }]] })) },
];

describe('what is counted', () => {
  it('a book page, a chapter and both downloads of a 0+ book', async () => {
    const id = await publish(site, { age_rating: '0+', parts: TWO });
    await open(`/books/${id}`);
    await open(`/books/${id}/read/2`);
    await open(`/books/${id}/download/epub`);
    await open(`/books/${id}/download/pdf`);
    await open(`/books/${id}/download/pdf`);
    expect(counts()).toEqual([
      'book|0|direct|||1',
      'chapter|2|direct|||1',
      'epub|0|direct|||1',
      'pdf|0|direct|||2',
    ]);
  });

  it('keeps the UTC day, the book and the site a reader came from, and nothing about the reader', async () => {
    const id = await publish(site, {});
    await open(`/books/${id}`, { 'cf-connecting-ip': '203.0.113.7', referer: 'https://example.com/secret?q=1' });
    expect({ ...site.db.prepare('select * from daily_counts').get() }).toEqual({
      day: '1970-01-01',
      edition_id: id,
      event: 'book',
      section: 0,
      via: 'ref',
      source: 'example.com',
      campaign: '',
      n: 1,
    });
  });

  it('a gated chapter and file count only past the age gate', async () => {
    const id = await publish(site, { age_rating: '18+' });
    expect((await open(`/books/${id}/read/1`)).status).toBe(302);
    expect((await open(`/books/${id}/download/epub`)).status).toBe(302);
    expect(counts()).toEqual([]);
    expect((await open(`/books/${id}/read/1`, { cookie: COOKIE_18 })).status).toBe(200);
    expect((await open(`/books/${id}/download/epub`, { cookie: COOKIE_18 })).status).toBe(200);
    expect(counts()).toEqual(['chapter|1|direct|||1', 'epub|0|direct|||1']);
  });

  it('HEAD, bots, prefetches, 301, 404 and direct file links do not count', async () => {
    const id = await publish(site, { age_rating: '0+' });
    const upper = '0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E';
    await open(`/books/${id}`, {}, 'HEAD');
    await open(`/books/${id}/download/epub`, {}, 'HEAD');
    await open(`/books/${id}`, { 'user-agent': 'facebookexternalhit/1.1' });
    await open(`/books/${id}`, { 'user-agent': '' });
    await open(`/books/${id}`, { 'sec-purpose': 'prefetch' });
    expect((await open(`/books/${upper}`)).status).toBe(301);
    expect((await open(`/books/${id}/read/9`)).status).toBe(404);
    expect((await open(`/books/${upper.toLowerCase()}`)).status).toBe(404);
    expect((await open(`/files/${sha(EPUB)}.epub`)).status).toBe(200);
    expect(counts()).toEqual([]);
  });

  it.each(['0+', '18+'] as const)('a %s file the disk lacks is a 404 and does not count', async (age_rating) => {
    const id = await publish(site, { age_rating });
    fs.rmSync(site.files.path(sha(EPUB), 'epub'));
    expect((await open(`/books/${id}/download/epub`, { cookie: COOKIE_18 })).status).toBe(404);
    expect(counts()).toEqual([]);
  });

  it('replacing a book and taking it down keep its counters', async () => {
    const id = await publish(site, {});
    await open(`/books/${id}`);
    await republish(site, id, { title: 'Нова назва' });
    await unpublish(site, id);
    expect(counts()).toEqual(['book|0|direct|||1']);
  });

  it('a counter that cannot be written leaves the page as it is and logs only the error', async () => {
    const id = await publish(site, {});
    site.db.exec('drop table daily_counts');
    expect((await open(`/books/${id}`)).status).toBe(200);
    expect(site.lines.map(({ event, error }) => ({ event, error }))).toEqual([
      { event: 'count_failed', error: 'no such table: daily_counts' },
    ]);
  });
});

describe('a database another process has locked', () => {
  it('is not waited for, and other writes keep their 5 s wait', async () => {
    // In the site's own temporary directory, which close() removes.
    const file = path.join(path.dirname(site.files.path(sha(EPUB), 'epub')), '..', 'lock.db');
    const db = openDb(file);
    const other = openDb(file);
    const lines: string[] = [];
    const log = pino({ base: null, timestamp: false }, { write: (s: string) => void lines.push(s.trim()) });
    const count = createCountVisit({ db, log, now: () => new Date(0), config: loadConfig({ ...ENV, DATA_DIR: '.' }) });
    const app = new Hono().get('/', (c) => {
      count(c, 'book', 'e');
      return c.text('page');
    });
    other.exec('begin immediate');
    const started = performance.now();
    const res = await app.request('/', { headers: { 'user-agent': CHROME } });
    const elapsed = performance.now() - started;
    other.exec('rollback');
    const timeout = { ...db.prepare('pragma busy_timeout').get() };
    db.close();
    other.close();
    expect(await res.text()).toBe('page');
    expect(lines).toEqual(['{"level":50,"event":"count_failed","error":"database is locked"}']);
    expect(elapsed).toBeLessThan(2500);
    expect(timeout).toEqual({ timeout: 5000 });
  });
});

describe('where a reader came from', () => {
  it('tells a labelled link, another site and this site apart', async () => {
    const id = await publish(site, {});
    await open(`/books/${id}${LABELS}`, { referer: 'https://l.facebook.com/' });
    await open(`/books/${id}`, { referer: 'https://www.example.com/page' });
    await open(`/books/${id}`, { referer: 'https://obscurabooks.com/' });
    await open(`/books/${id}?utm_source=%D1%84%D0%B1`);
    expect(counts()).toEqual([
      'book|0|other|||1',
      'book|0|ref|example.com||1',
      'book|0|site|||1',
      'book|0|utm|facebook|rizdvo|1',
    ]);
  });

  it('takes the first of repeated labels', async () => {
    const id = await publish(site, {});
    await open(`/books/${id}?utm_source=x&utm_source=reddit`);
    expect(counts()).toEqual(['book|0|utm|x||1']);
  });
});

describe('labels in links', () => {
  it('the book page carries them to its chapters and downloads and nowhere else', async () => {
    const id = await publish(site, { parts: TWO });
    const { body } = await open(`/books/${id}${LABELS}`);
    const labelled = [...body.matchAll(/href="([^"]*utm_[^"]*)"/g)].map((m) => m[1]);
    expect(labelled).toEqual([
      `/books/${id}/read/1${HTML_LABELS}`,
      `/books/${id}/download/epub${HTML_LABELS}`,
      `/books/${id}/download/pdf${HTML_LABELS}`,
      `/books/${id}/read/1${HTML_LABELS}`,
      `/books/${id}/read/2${HTML_LABELS}`,
    ]);
  });

  it('a chapter carries them to the book, its contents and the next chapter', async () => {
    const id = await publish(site, { age_rating: '0+', parts: TWO });
    const { body } = await open(`/books/${id}/read/1${LABELS}`);
    const labelled = [...body.matchAll(/href="([^"]*utm_[^"]*)"/g)].map((m) => m[1]);
    expect(labelled).toEqual([
      `/books/${id}${HTML_LABELS}`,
      `/books/${id}${HTML_LABELS}#toc`,
      `/books/${id}/read/2${HTML_LABELS}`,
    ]);
  });

  it('the last chapter carries them to the previous one', async () => {
    const id = await publish(site, { age_rating: '0+', parts: TWO });
    const { body } = await open(`/books/${id}/read/2${LABELS}`);
    expect(body).toContain(`<a href="/books/${id}/read/1${HTML_LABELS}">← Попередній</a>`);
  });

  it('a label that is not kept is not carried', async () => {
    const id = await publish(site, {});
    expect((await open(`/books/${id}?utm_source=%3Cb%3E`)).body).not.toContain('utm_');
  });

  it('a redirect to the lower-case id keeps the labels and drops the rest of the query', async () => {
    const res = await open(`/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E${LABELS}&x=1`);
    expect(res.headers.get('location')).toBe(`/books/0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e${LABELS}`);
  });

  it('go from a post through the age gate to a chapter and the EPUB', async () => {
    const id = await publish(site, { age_rating: '18+' });
    await open(`/books/${id}${LABELS}`);
    const gate = (await open(`/books/${id}/read/1${LABELS}`)).headers.get('location') ?? '';
    const next = new URL(gate, 'https://obscurabooks.com').searchParams.get('next') ?? '';
    expect(next).toBe(`/books/${id}/read/1${LABELS}`);
    await open(next, { cookie: COOKIE_18 });
    await open(`/books/${id}/download/epub${LABELS}`, { cookie: COOKIE_18 });
    expect(counts()).toEqual([
      'book|0|utm|facebook|rizdvo|1',
      'chapter|1|utm|facebook|rizdvo|1',
      'epub|0|utm|facebook|rizdvo|1',
    ]);
  });
});

describe('canonical address', () => {
  const canonical = (body: string) => /<link rel="canonical" href="([^"]*)"/.exec(body)?.[1];

  it('is given for any utm_ parameter and only then', async () => {
    const id = await publish(site, { age_rating: '0+' });
    const base = `https://obscurabooks.com/books/${id}`;
    expect(canonical((await open(`/books/${id}${LABELS}`)).body)).toBe(base);
    expect(canonical((await open(`/books/${id}?utm_medium=social`)).body)).toBe(base);
    expect(canonical((await open(`/books/${id}/read/1${LABELS}`)).body)).toBe(`${base}/read/1`);
    expect(canonical((await open(`/books/${id}`)).body)).toBeUndefined();
    expect(canonical((await open(`/books/${id}/read/1`)).body)).toBeUndefined();
  });
});

describe('downloads of a 0+ book', () => {
  it('go through the server: an uncached redirect without labels', async () => {
    const id = await publish(site, { age_rating: '0+' });
    const res = await open(`/books/${id}/download/epub${LABELS}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/files/${sha(EPUB)}.epub`);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });
});
