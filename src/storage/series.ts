import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from './db.js';
import { transliterate } from './slug.js';

/**
 * Slug of a series title: the same KMU-2010 transliteration as author slugs, but with no
 * `-2`, `-3` suffixes, so one title (in any letter case) is one series.
 */
export function seriesSlug(title: string): string {
  const slug = transliterate(title);
  return slug === '' ? 'series' : slug;
}

/**
 * The series a book's `cycle_title` puts it in, or null. A blank title (the manifest schema
 * allows "") is no series. replaceBook and syncSeries both use this, so they always agree.
 */
export function seriesOf(cycleTitle: string | null | undefined): { slug: string; title: string } | null {
  if (cycleTitle === null || cycleTitle === undefined || cycleTitle.trim() === '') return null;
  return { slug: seriesSlug(cycleTitle), title: cycleTitle };
}

/**
 * Realigns `books.cycle_slug` and `series_search` with `books.cycle_title`, in one
 * transaction. Runs at startup: a book written by the previous release (after a rollback)
 * has a missing or stale slug and search row. Returns how many slugs changed.
 */
export function syncSeries(db: DatabaseSync): { updated: number } {
  return inTransaction(db, () => {
    const setSlug = db.prepare('update books set cycle_slug = ? where edition_id = ?');
    let updated = 0;
    for (const r of db.prepare('select edition_id, cycle_title, cycle_slug from books').all()) {
      const series = seriesOf(r.cycle_title === null ? null : String(r.cycle_title));
      const slug = series?.slug ?? null;
      if (slug === r.cycle_slug) continue;
      setSlug.run(slug, String(r.edition_id));
      updated += 1;
    }
    db.exec('delete from series_search');
    db.exec(
      `insert into series_search (cycle_title, edition_id)
       select cycle_title, edition_id from books where cycle_slug is not null`,
    );
    return { updated };
  });
}
