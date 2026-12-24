import type { Context } from 'hono';
import type { AppDeps } from '../app.js';
import { addCount, type CountEvent, isCounted } from '../stats/count.js';
import { labelQuery, readOrigin } from '../stats/source.js';
import { BUSY_TIMEOUT_MS } from '../storage/db.js';

// STATS-001 on the site: counting an opening once its answer is ready, and carrying the label
// of a post through the links of one book. No cookie takes part.

const labels = (c: Context) => ({ source: c.req.query('utm_source'), campaign: c.req.query('utm_campaign') });

/** The labels of this request as a query string for the book's own links, or ''. */
export function carriedLabels(c: Context): string {
  return labelQuery(readOrigin(labels(c), undefined, ''));
}

/** Whether the address has any utm_ parameter, so the page must name its canonical address. */
export function hasLabels(c: Context): boolean {
  return Object.keys(c.req.query()).some((name) => name.startsWith('utm_'));
}

export type CountVisit = (c: Context, event: CountEvent, editionId: string, section?: number) => void;

/**
 * Counts a reader's opening. It is called with the answer already made, and a counter that
 * cannot be written is only logged: statistics never cost a reader the page. SQLite waits
 * synchronously, so a database locked by another process would stop the whole site for the
 * wait; a counter does not wait at all.
 */
export function createCountVisit({ db, log, now, config }: Pick<AppDeps, 'db' | 'log' | 'now' | 'config'>): CountVisit {
  const siteOrigin = new URL(config.publicBaseUrl).origin;
  return (c, event, editionId, section = 0) => {
    try {
      if (!isCounted(c.req.method, (name) => c.req.header(name))) return;
      const origin = readOrigin(labels(c), c.req.header('referer'), siteOrigin);
      db.exec('pragma busy_timeout = 0');
      try {
        addCount(db, now().toISOString().slice(0, 10), editionId, event, section, origin);
      } finally {
        db.exec(`pragma busy_timeout = ${BUSY_TIMEOUT_MS}`);
      }
    } catch (err) {
      log.error({ event: 'count_failed', error: err instanceof Error ? err.message : String(err) });
    }
  };
}
