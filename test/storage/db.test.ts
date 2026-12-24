import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, openDb } from '../../src/storage/db.js';

let dir: string;
let file: string;
const open: DatabaseSync[] = [];

function openTracked(p: string): DatabaseSync {
  const db = openDb(p);
  open.push(db);
  return db;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-lib-'));
  file = path.join(dir, 'library.db');
});

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const plain = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r }));

const count = (db: DatabaseSync) => Number(db.prepare('select count(*) as n from schema_migrations').get()?.n);

describe('openDb', () => {
  // The single pin of the migration list: it grows with each migration.
  it('records exactly the migrations of this release on a new database', () => {
    const db = openTracked(file);
    expect(plain(db.prepare('select version from schema_migrations order by version').all())).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
    ]);
    expect(SCHEMA_VERSION).toBe(3);
  });

  it('uses WAL, foreign keys and a 5 s busy timeout', () => {
    const db = openTracked(file);
    expect({ ...db.prepare('pragma journal_mode').get() }).toEqual({ journal_mode: 'wal' });
    expect({ ...db.prepare('pragma foreign_keys').get() }).toEqual({ foreign_keys: 1 });
    expect({ ...db.prepare('pragma busy_timeout').get() }).toEqual({ timeout: 5000 });
  });

  it('creates the tables of the spec', () => {
    const db = openTracked(file);
    const names = db
      .prepare(
        `select name from sqlite_master where type = 'table' and name in
           ('books', 'authors', 'book_authors', 'book_genres', 'sections', 'search') order by name`,
      )
      .all()
      .map((r) => r.name);
    expect(names).toEqual(['authors', 'book_authors', 'book_genres', 'books', 'search', 'sections']);
  });

  it('adds the counters to a database of the previous release and keeps its books', () => {
    const first = openDb(file);
    first
      .prepare(
        `insert into books (edition_id, title, language, annotation, age_rating, ai_involvement,
           cover_sha, cover_ext, epub_sha, pdf_sha, word_count, published_at, updated_at, package_sha256)
         values ('e1', 'T', 'uk', '', '0+', 'manual', 'c', 'jpg', 'e', 'p', 0, 'x', 'x', 'k')`,
      )
      .run();
    first.exec('drop table daily_counts; delete from schema_migrations where version = 3');
    first.close();

    const db = openTracked(file);
    expect(plain(db.prepare('select edition_id from books').all())).toEqual([{ edition_id: 'e1' }]);
    expect(plain(db.prepare('select n from daily_counts').all())).toEqual([]);
  });

  it('does not add migration rows when reopened', () => {
    const first = openDb(file);
    const before = count(first);
    first.close();
    expect(count(openTracked(file))).toBe(before);
  });

  it('opens a database migrated forward by a later release (Focus 5)', () => {
    const first = openDb(file);
    first
      .prepare(
        `insert into books (edition_id, title, language, annotation, age_rating, ai_involvement,
           cover_sha, cover_ext, epub_sha, pdf_sha, word_count, published_at, updated_at, package_sha256)
         values ('e1', 'T', 'uk', '', '0+', 'manual', 'c', 'jpg', 'e', 'p', 0, 'x', 'x', 'k')`,
      )
      .run();
    first.exec('alter table books add column extra text');
    first.prepare("insert into schema_migrations (version, applied_at) values (999, 'later')").run();
    const before = count(first);
    first.close();

    const db = openTracked(file);
    expect(plain(db.prepare('select edition_id from books').all())).toEqual([{ edition_id: 'e1' }]);
    expect(count(db)).toBe(before);
    expect(plain(db.prepare('select applied_at from schema_migrations where version = 999').all())).toEqual([
      { applied_at: 'later' },
    ]);
  });
});
