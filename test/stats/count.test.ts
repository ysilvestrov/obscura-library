import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCount, isCounted } from '../../src/stats/count.js';
import type { Origin } from '../../src/stats/source.js';
import { openDb } from '../../src/storage/db.js';

let db: DatabaseSync;
beforeEach(() => {
  db = openDb(':memory:');
});
afterEach(() => db.close());

const POST: Origin = { via: 'utm', source: 'x', campaign: 'post' };
const NEW: Origin = { via: 'utm', source: 'new', campaign: '' };
const DAY = '2026-12-24';
const rows = (where = '1 = 1') =>
  db
    .prepare(`select day, edition_id, event, section, via, source, campaign, n from daily_counts where ${where} order by day, event`)
    .all()
    .map((r) => Object.values(r).join('|'));

// Fills a day with `n` distinct rows of other labels.
function fill(day: string, n: number) {
  db.prepare(
    `with recursive k(i) as (select 1 union all select i + 1 from k where i < ?)
     insert into daily_counts select ?, 'e', 'book', 0, 'utm', 'fill' || i, '', 1 from k`,
  ).run(n, day);
}

describe('addCount', () => {
  it('adds up the same event of a day and keeps days, events and chapters apart', () => {
    addCount(db, DAY, 'e', 'book', 0, POST);
    addCount(db, DAY, 'e', 'book', 0, POST);
    addCount(db, DAY, 'e', 'chapter', 2, POST);
    addCount(db, '2026-12-25', 'e', 'book', 0, POST);
    expect(rows()).toEqual([
      '2026-12-24|e|book|0|utm|x|post|2',
      '2026-12-24|e|chapter|2|utm|x|post|1',
      '2026-12-25|e|book|0|utm|x|post|1',
    ]);
  });

  it('gives a new label its own row up to the 5000th row of the day', () => {
    fill(DAY, 4999);
    addCount(db, DAY, 'e', 'book', 0, NEW);
    expect(rows("source = 'new'")).toEqual(['2026-12-24|e|book|0|utm|new||1']);
  });

  it('past 5000 rows counts a new label as other, and a known label as before', () => {
    addCount(db, DAY, 'e', 'book', 0, POST);
    fill(DAY, 4999);
    addCount(db, DAY, 'e', 'book', 0, NEW);
    addCount(db, DAY, 'e', 'book', 0, NEW);
    addCount(db, DAY, 'e', 'book', 0, POST);
    expect(rows("source = 'new'")).toEqual([]);
    expect(rows("via = 'other'")).toEqual(['2026-12-24|e|book|0|other|||2']);
    expect(rows("source = 'x'")).toEqual(['2026-12-24|e|book|0|utm|x|post|2']);
  });

  it('the limit is of one day', () => {
    fill(DAY, 5000);
    addCount(db, '2026-12-25', 'e', 'book', 0, NEW);
    expect(rows("source = 'new'")).toEqual(['2026-12-25|e|book|0|utm|new||1']);
  });
});

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const FB_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0.0.0;FBBV/1;FBDV/iPhone14,5]';
const counted = (method: string, headers: Record<string, string>) => isCounted(method, (name) => headers[name]);

describe('isCounted', () => {
  it.each([
    ['a browser', 'GET', { 'user-agent': CHROME }, true],
    ['the browser inside the Facebook app', 'GET', { 'user-agent': FB_APP }, true],
    ['HEAD', 'HEAD', { 'user-agent': CHROME }, false],
    ['no User-Agent', 'GET', {}, false],
    ['a blank User-Agent', 'GET', { 'user-agent': ' ' }, false],
    ['a link preview', 'GET', { 'user-agent': 'TelegramBot (like TwitterBot)' }, false],
    ['a crawler', 'GET', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, false],
    ['a prefetch', 'GET', { 'user-agent': CHROME, 'sec-purpose': 'prefetch;prerender' }, false],
    ['an old prefetch', 'GET', { 'user-agent': CHROME, purpose: 'prefetch' }, false],
  ])('%s', (_name, method, headers, expected) => {
    expect(counted(method, headers)).toBe(expected);
  });
});
