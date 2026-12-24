import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { RateLimit } from '../publish/rate-limit.js';
import { rateLimited, type TokenCheck } from '../publish/token.js';
import { bookStats, countingSince, libraryStats } from './queries.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const READS_PER_MINUTE = 60;

// A day that exists, written YYYY-MM-DD: 2026-02-30 parses to another day and is refused.
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function registerStatsRoutes(
  app: Hono,
  { db, now }: { db: DatabaseSync; now(): Date },
  checkToken: TokenCheck,
): void {
  // Reads have a window of their own, so looking at numbers never holds up a publication.
  const reads = new RateLimit(READS_PER_MINUTE, 60_000, now);

  const guard: MiddlewareHandler = async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const refused = checkToken(c);
    if (refused !== null) return refused;
    if (!reads.hit()) return rateLimited(c, reads);
    return next();
  };

  // The days asked for, from the first counting day to today unless given; null when invalid.
  const range = (c: Context) => {
    const since = countingSince(db);
    const to = c.req.query('to') ?? now().toISOString().slice(0, 10);
    const from = c.req.query('from') ?? (since < to ? since : to);
    return isDay(from) && isDay(to) && from <= to ? { since, from, to } : null;
  };

  app.get('/api/stats', guard, (c) => {
    const days = range(c);
    if (days === null) return c.json({ error: 'range' }, 400);
    return c.json({ schema: 1, ...days, ...libraryStats(db, days.from, days.to) });
  });

  app.get('/api/stats/:id', guard, (c) => {
    const id = c.req.param('id').toLowerCase();
    if (!UUID.test(id)) return c.json({ error: 'edition_id' }, 400);
    const days = range(c);
    if (days === null) return c.json({ error: 'range' }, 400);
    return c.json({ schema: 1, ...days, ...bookStats(db, id, days.from, days.to) });
  });
}
