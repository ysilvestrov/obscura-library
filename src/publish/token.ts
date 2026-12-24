import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Context } from 'hono';
import type { Logger } from 'pino';
import type { Config } from '../config.js';
import { RateLimit } from './rate-limit.js';

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

function remoteAddress(c: Context): string | null {
  const incoming = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming;
  return c.req.header('cf-connecting-ip') ?? incoming?.socket?.remoteAddress ?? null;
}

export function rateLimited(c: Context, window: RateLimit) {
  c.header('Retry-After', String(window.retryAfterSeconds()));
  return c.json({ error: 'rate_limited' }, 429);
}

/** Null when the request has the publishing token, otherwise the 401 or 429 to answer with. */
export type TokenCheck = (c: Context) => Response | null;

/**
 * The token check of every /api/ route, in constant time. One per app: failed attempts share
 * one window of 10 a minute, whatever route they try. Each route group keeps its own window
 * for requests with the right token, so a stranger cannot lock the publisher out.
 */
export function createTokenCheck({ config, log, now }: { config: Config; log: Logger; now(): Date }): TokenCheck {
  const failed = new RateLimit(10, 60_000, now);
  const expected = digest(`Bearer ${config.publishToken}`);
  return (c) => {
    const given = digest(c.req.header('authorization') ?? '');
    if (timingSafeEqual(given, expected)) return null;
    log.warn({ event: 'publish_auth_failed', ip: remoteAddress(c) });
    if (!failed.hit()) return rateLimited(c, failed);
    return c.json({ error: 'unauthorized' }, 401);
  };
}
