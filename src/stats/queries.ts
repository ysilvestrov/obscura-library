import type { DatabaseSync } from 'node:sqlite';

// STATS-001: totals of daily_counts for the days from..to, both included.

export interface Counts {
  book: number;
  chapter: number;
  epub: number;
  pdf: number;
}

type Row = Record<string, unknown>;

const SOURCES_SHOWN = 100;

// A sum over no rows is null, which the outer coalesce turns into 0.
const SUMS = (['book', 'chapter', 'epub', 'pdf'] as const)
  .map((e) => `coalesce(sum(case when event = '${e}' then n end), 0) as ${e}`)
  .join(', ');

const counts = (r: Row | undefined): Counts => ({
  book: Number(r?.book),
  chapter: Number(r?.chapter),
  epub: Number(r?.epub),
  pdf: Number(r?.pdf),
});

/** The first day of counting: the day migration 3 was applied. */
export function countingSince(db: DatabaseSync): string {
  return String(db.prepare('select applied_at from schema_migrations where version = 3').get()?.applied_at).slice(0, 10);
}

// `where` is one of the two fixed conditions below, never text from a request.
function summary(db: DatabaseSync, where: string, params: string[]) {
  const from = `from daily_counts where ${where}`;
  const sources = db
    .prepare(
      `select via, source, campaign, ${SUMS} ${from} group by via, source, campaign
       order by sum(n) desc, via, source, campaign`,
    )
    .all(...params);
  return {
    totals: counts(db.prepare(`select ${SUMS} ${from}`).get(...params)),
    days: db
      .prepare(`select day, ${SUMS} ${from} group by day order by day`)
      .all(...params)
      .map((r) => ({ day: String(r.day), ...counts(r) })),
    sources: sources.slice(0, SOURCES_SHOWN).map((r) => ({
      via: String(r.via),
      source: String(r.source),
      campaign: String(r.campaign),
      ...counts(r),
    })),
    sources_omitted: Math.max(0, sources.length - SOURCES_SHOWN),
  };
}

const total = (c: Counts) => c.book + c.chapter + c.epub + c.pdf;

/** The whole library: every published book, and each one taken down that has counters in the range. */
export function libraryStats(db: DatabaseSync, from: string, to: string) {
  const { totals, days, sources, sources_omitted } = summary(db, 'day between ? and ?', [from, to]);
  const books = db
    .prepare(
      `with ids as (
         select edition_id from books
         union select edition_id from daily_counts where day between ?1 and ?2
       )
       select ids.edition_id, b.title, ${SUMS}
       from ids
         left join books b on b.edition_id = ids.edition_id
         left join daily_counts d on d.edition_id = ids.edition_id and d.day between ?1 and ?2
       group by ids.edition_id order by ids.edition_id`,
    )
    .all(from, to)
    .map((r) => ({
      edition_id: String(r.edition_id),
      title: r.title === null ? null : String(r.title),
      ...counts(r),
    }))
    .sort((a, b) => total(b) - total(a));
  return { totals, days, books, sources, sources_omitted };
}

/**
 * One book. Chapters are counted by number: each chapter of the current version, zeros
 * included, and each counted number the current version no longer has, without a title.
 */
export function bookStats(db: DatabaseSync, id: string, from: string, to: string) {
  const { totals, days, sources, sources_omitted } = summary(db, 'day between ? and ? and edition_id = ?', [from, to, id]);
  const title = db.prepare('select title from books where edition_id = ?').get(id)?.title;
  const chapters = new Map<number, { n: number; title: string | null; count: number }>();
  for (const r of db.prepare('select position, title from sections where edition_id = ?').all(id)) {
    const n = Number(r.position);
    chapters.set(n, { n, title: String(r.title), count: 0 });
  }
  for (const r of db
    .prepare(
      `select section, sum(n) as n from daily_counts
       where day between ? and ? and edition_id = ? and event = 'chapter' group by section`,
    )
    .all(from, to, id)) {
    const n = Number(r.section);
    chapters.set(n, { n, title: chapters.get(n)?.title ?? null, count: Number(r.n) });
  }
  return {
    edition_id: id,
    title: title === undefined ? null : String(title),
    totals,
    days,
    chapters: [...chapters.values()].sort((a, b) => a.n - b.n),
    sources,
    sources_omitted,
  };
}
