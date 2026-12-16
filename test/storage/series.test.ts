import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteBook, replaceBook } from '../../src/storage/books.js';
import { openDb } from '../../src/storage/db.js';
import { seriesOf, seriesSlug, syncSeries } from '../../src/storage/series.js';
import { makeManifest } from '../fixtures/manifest.js';

const ID1 = '0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e';
const ID2 = '9a1c3e5f-7b2d-4c6e-8f1a-2b3c4d5e6f70';
const T1 = new Date('2026-12-01T10:00:00.000Z');
const T2 = new Date('2026-12-05T12:30:00.000Z');

let db: DatabaseSync;
beforeEach(() => {
  db = openDb(':memory:');
});
afterEach(() => db.close());

const rows = (sql: string) => db.prepare(sql).all().map((r) => ({ ...r }));
const slugs = () => rows('select edition_id, cycle_slug from books order by edition_id');
const searchRows = () => rows('select edition_id, cycle_title from series_search order by edition_id');

describe('seriesSlug', () => {
  // Written by hand by KMU-2010: в→v at the start of a word, і→i, д→d, ь dropped, и→y.
  it('transliterates «Відьми Міста» to vidmy-mista', () => {
    expect(seriesSlug('Відьми Міста')).toBe('vidmy-mista');
  });

  it('gives "series" when nothing is left', () => {
    expect(seriesSlug('!!!')).toBe('series');
    expect(seriesSlug('')).toBe('series');
  });

  it('keeps a Latin title as it is, lower-cased (not the author fallback)', () => {
    expect(seriesSlug('Author')).toBe('author');
  });

  // Combining marks are dropped after NFD: è → e, û → u.
  it('drops Latin diacritics', () => {
    expect(seriesSlug('Crème Brûlée')).toBe('creme-brulee');
  });
});

describe('seriesOf', () => {
  it('trims the title', () => {
    expect(seriesOf(' Відьми Міста ')).toEqual({ slug: 'vidmy-mista', title: 'Відьми Міста' });
  });

  it('a blank or missing title is no series', () => {
    expect(seriesOf('  ')).toBeNull();
    expect(seriesOf('')).toBeNull();
    expect(seriesOf(undefined)).toBeNull();
    expect(seriesOf(null)).toBeNull();
  });
});

describe('migration 2', () => {
  it('adds books.cycle_slug and the series_search table', () => {
    expect(rows("select name from pragma_table_info('books') where name = 'cycle_slug'")).toEqual([
      { name: 'cycle_slug' },
    ]);
    expect(rows("select name from sqlite_master where name in ('series_search', 'books_cycle_slug') order by name")).toEqual([
      { name: 'books_cycle_slug' },
      { name: 'series_search' },
    ]);
  });
});

describe('replaceBook and deleteBook keep the series', () => {
  it('two books of one title share one slug, with no suffix', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Відьми Міста' }), 'p1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ cycle_title: 'Відьми Міста' }), 'p2', 'jpg', T2);
    expect(slugs()).toEqual([
      { edition_id: ID1, cycle_slug: 'vidmy-mista' },
      { edition_id: ID2, cycle_slug: 'vidmy-mista' },
    ]);
    expect(searchRows()).toEqual([
      { edition_id: ID1, cycle_title: 'Відьми Міста' },
      { edition_id: ID2, cycle_title: 'Відьми Міста' },
    ]);
  });

  it('a book without a series, or with a blank title, has no slug and no search row', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: undefined, cycle_number: undefined }), 'p1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ cycle_title: '   ' }), 'p2', 'jpg', T2);
    expect(slugs()).toEqual([
      { edition_id: ID1, cycle_slug: null },
      { edition_id: ID2, cycle_slug: null },
    ]);
    expect(searchRows()).toEqual([]);
  });

  it('a replacement moves the book to its new series and leaves one search row', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Відьми Міста' }), 'p1', 'jpg', T1);
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Ліси' }), 'p2', 'jpg', T2);
    expect(slugs()).toEqual([{ edition_id: ID1, cycle_slug: 'lisy' }]);
    expect(searchRows()).toEqual([{ edition_id: ID1, cycle_title: 'Ліси' }]);
  });

  it('a replacement without a series clears the slug and the search row', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Ліси' }), 'p1', 'jpg', T1);
    replaceBook(db, ID1, makeManifest({ cycle_title: undefined }), 'p2', 'jpg', T2);
    expect(slugs()).toEqual([{ edition_id: ID1, cycle_slug: null }]);
    expect(searchRows()).toEqual([]);
  });

  it('deleteBook removes the search row', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Ліси' }), 'p1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ cycle_title: 'Ліси' }), 'p2', 'jpg', T2);
    deleteBook(db, ID1);
    expect(searchRows()).toEqual([{ edition_id: ID2, cycle_title: 'Ліси' }]);
  });
});

describe('syncSeries', () => {
  it('on an empty library changes nothing', () => {
    expect(syncSeries(db)).toEqual({ updated: 0 });
    expect(searchRows()).toEqual([]);
  });

  it('fills a book written by the previous release (no slug, no search row), then is idle', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Відьми Міста' }), 'p1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ cycle_title: undefined }), 'p2', 'jpg', T2);
    db.exec('update books set cycle_slug = null');
    db.exec('delete from series_search');
    expect(syncSeries(db)).toEqual({ updated: 1 });
    expect(slugs()).toEqual([
      { edition_id: ID1, cycle_slug: 'vidmy-mista' },
      { edition_id: ID2, cycle_slug: null },
    ]);
    expect(searchRows()).toEqual([{ edition_id: ID1, cycle_title: 'Відьми Міста' }]);
    expect(syncSeries(db)).toEqual({ updated: 0 });
  });

  it('fixes a stale slug and drops a search row left by a removed book', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Відьми Міста' }), 'p1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ cycle_title: 'Ліси' }), 'p2', 'jpg', T2);
    // The previous release re-published ID1 under another title and removed ID2 by hand.
    db.exec("update books set cycle_title = 'Ліси' where edition_id = '" + ID1 + "'");
    db.exec("delete from books where edition_id = '" + ID2 + "'");
    expect(syncSeries(db)).toEqual({ updated: 1 });
    expect(slugs()).toEqual([{ edition_id: ID1, cycle_slug: 'lisy' }]);
    expect(searchRows()).toEqual([{ edition_id: ID1, cycle_title: 'Ліси' }]);
  });

  it('clears the slug of a book whose series was removed', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: 'Ліси' }), 'p1', 'jpg', T1);
    db.exec('update books set cycle_title = null');
    expect(syncSeries(db)).toEqual({ updated: 1 });
    expect(slugs()).toEqual([{ edition_id: ID1, cycle_slug: null }]);
    expect(searchRows()).toEqual([]);
  });
});
