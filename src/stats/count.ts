import type { DatabaseSync } from 'node:sqlite';
import { isbot } from 'isbot';
import { type Origin, OTHER } from './source.js';

export type CountEvent = 'book' | 'chapter' | 'epub' | 'pdf';

/**
 * Rows a day may have before new labels stop getting rows of their own. Labels come from
 * strangers, so without it anyone could grow the database at will.
 */
export const DAILY_ROW_LIMIT = 5000;

/**
 * Adds one to the counter of this day (UTC, YYYY-MM-DD), book, event, chapter (0 for the other
 * events) and origin. Once the day has DAILY_ROW_LIMIT rows, an origin without a row counts as
 * `other`; those rows are at most one per book, event and chapter.
 */
export function addCount(
  db: DatabaseSync,
  day: string,
  editionId: string,
  event: CountEvent,
  section: number,
  origin: Origin,
): void {
  const { via, source, campaign } = origin;
  const { changes } = db
    .prepare(
      `update daily_counts set n = n + 1
       where day = ? and edition_id = ? and event = ? and section = ? and via = ? and source = ? and campaign = ?`,
    )
    .run(day, editionId, event, section, via, source, campaign);
  if (Number(changes) > 0) return;
  const rows = Number(db.prepare('select count(*) as n from daily_counts where day = ?').get(day)?.n);
  const kept = rows < DAILY_ROW_LIMIT ? origin : OTHER;
  db.prepare(
    `insert into daily_counts (day, edition_id, event, section, via, source, campaign, n)
     values (?, ?, ?, ?, ?, ?, ?, 1) on conflict do update set n = n + 1`,
  ).run(day, editionId, event, section, kept.via, kept.source, kept.campaign);
}

/**
 * Whether a request is a reader's opening: a GET (Hono runs GET handlers for HEAD too) that is
 * not a prefetch and not from a bot. isbot takes a missing User-Agent for a person; no browser
 * sends none, so that is refused here.
 */
export function isCounted(method: string, header: (name: string) => string | undefined): boolean {
  if (method !== 'GET') return false;
  const purpose = `${header('sec-purpose') ?? ''} ${header('purpose') ?? ''}`.toLowerCase();
  if (purpose.includes('prefetch')) return false;
  const agent = (header('user-agent') ?? '').trim();
  return agent !== '' && !isbot(agent);
}
