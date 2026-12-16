import type { Context } from 'hono';
import type { AgeRating } from '../storage/manifest-types.js';

/**
 * The age gate for reading and downloading a 16+ or 18+ book: null when the reader may go
 * on, otherwise the redirect to /age with the current path and query in `next`.
 *
 * Stub until the signed `age_ok` cookie exists (task 5): it lets no one through.
 */
export function requireAge(c: Context, _rating: Exclude<AgeRating, '0+'>): Response | null {
  const url = new URL(c.req.url);
  return c.redirect(`/age?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
}
