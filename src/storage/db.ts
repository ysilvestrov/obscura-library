import { DatabaseSync } from 'node:sqlite';

// SERVER-001. Migrations only go forward and stay compatible (add columns and
// tables, never drop or rename), so a previous release still runs on a database a
// later release has migrated: rollback does not clean data.
// No CHECK constraints: SQLite cannot widen one additively, so values are validated
// by the manifest schema before they reach the database.
const MIGRATIONS: readonly { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      create table books (
        edition_id text primary key,
        publisher_id text not null default 'owner',
        state text not null default 'published',
        title text not null,
        language text not null,
        annotation text not null,
        age_rating text not null,
        ai_involvement text not null,
        cycle_title text,
        cycle_number integer,
        cover_sha text not null,
        cover_ext text not null,
        epub_sha text not null,
        pdf_sha text not null,
        word_count integer not null,
        published_at text not null,
        updated_at text not null,
        package_sha256 text not null
      );

      create table authors (
        id integer primary key,
        slug text not null unique,
        display_name text not null
      );
      create index authors_display_name on authors (display_name);

      create table book_authors (
        edition_id text not null references books (edition_id) on delete cascade,
        position integer not null,
        author_id integer not null references authors (id),
        primary key (edition_id, position)
      );
      create index book_authors_author on book_authors (author_id);

      create table book_genres (
        edition_id text not null references books (edition_id) on delete cascade,
        code text not null,
        label_uk text not null,
        label_en text not null,
        primary key (edition_id, code)
      );
      create index book_genres_code on book_genres (code);

      create table sections (
        edition_id text not null references books (edition_id) on delete cascade,
        part_position integer not null,
        part_title text,
        position integer not null,
        title text not null,
        body_json text not null,
        primary key (edition_id, position)
      );

      create virtual table search using fts5 (
        title, annotation, authors, body, edition_id unindexed,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `,
  },
  {
    // Series (amendment 2026-12-16). Additive only: the previous release ignores both and
    // leaves them stale when it writes; syncSeries at startup realigns them with books.
    version: 2,
    sql: `
      alter table books add column cycle_slug text;
      create index books_cycle_slug on books (cycle_slug);
      create virtual table series_search using fts5 (
        cycle_title, edition_id unindexed,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `,
  },
  {
    // STATS-001: totals only, nothing about a reader. No foreign key: replacing a book deletes
    // and inserts its rows, and the counters of a book taken down stay.
    version: 3,
    sql: `
      create table daily_counts (
        day text not null,
        edition_id text not null,
        event text not null,
        section integer not null,
        via text not null,
        source text not null,
        campaign text not null,
        n integer not null,
        primary key (day, edition_id, event, section, via, source, campaign)
      ) without rowid;
    `,
  },
];

export const SCHEMA_VERSION: number = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/** How long a write waits for another process that holds the database. */
export const BUSY_TIMEOUT_MS = 5000;

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`pragma busy_timeout = ${BUSY_TIMEOUT_MS}`);
  db.exec('pragma journal_mode = wal');
  db.exec('pragma foreign_keys = on');
  db.exec('create table if not exists schema_migrations (version integer primary key, applied_at text)');
  migrate(db);
  return db;
}

/** Runs fn in one `begin immediate` transaction, rolled back if fn throws. */
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('begin immediate');
  try {
    const result = fn();
    db.exec('commit');
    return result;
  } catch (err) {
    db.exec('rollback');
    throw err;
  }
}

function migrate(db: DatabaseSync): void {
  inTransaction(db, () => {
    const row = db.prepare('select max(version) as v from schema_migrations').get();
    const current = typeof row?.v === 'number' ? row.v : 0;
    const record = db.prepare('insert into schema_migrations (version, applied_at) values (?, ?)');
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      db.exec(m.sql);
      record.run(m.version, new Date().toISOString());
    }
  });
}
