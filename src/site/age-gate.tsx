import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import type { AgeRating } from '../storage/manifest-types.js';
import { Layout } from './layout.js';
import { renderBadRequest, renderForbidden, renderPage } from './pages.js';

export type AgeLevel = 16 | 18;

const COOKIE = 'age_ok';
const COOKIE_ATTRIBUTES = 'Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax';
const VALUE = /^(16|18)\.([a-f0-9]{64})$/;
const NEXT_LIMIT = 512;

const hmac = (secret: string, level: AgeLevel) =>
  createHmac('sha256', secret).update(`age_ok:${level}`).digest('hex');

/** The cookie value for a confirmed age: `<level>.<hex HMAC-SHA256(secret, 'age_ok:<level>')>`. */
export function signAge(secret: string, level: AgeLevel): string {
  return `${level}.${hmac(secret, level)}`;
}

/**
 * The confirmed age in a cookie value, or 0 for anything else: a missing value, another
 * format, another secret. The signature is compared in constant time; the strict format
 * guarantees both sides are 64 hex characters, so the lengths always match.
 */
export function readAge(secret: string, value: string | undefined): 0 | AgeLevel {
  const m = VALUE.exec(value ?? '');
  if (m === null) return 0;
  const level: AgeLevel = m[1] === '18' ? 18 : 16;
  const given = Buffer.from(m[2] ?? '', 'utf8');
  const expected = Buffer.from(hmac(secret, level), 'utf8');
  return timingSafeEqual(given, expected) ? level : 0;
}

/**
 * Where to go after the confirmation: a local path only. It starts with one `/`, has no `\`,
 * no control characters (browsers strip tabs and newlines, which would turn `/\t/x` into
 * `//x`) and at most 512 characters; anything else is `/`.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string') return '/';
  if (next.length > NEXT_LIMIT) return '/';
  if (!next.startsWith('/') || next.startsWith('//')) return '/';
  if (next.includes('\\') || /[\x00-\x1f\x7f]/.test(next)) return '/';
  return next;
}

const NEEDED: Record<Exclude<AgeRating, '0+'>, AgeLevel> = { '16+': 16, '18+': 18 };

/**
 * The age gate for reading and downloading a 16+ or 18+ book: null when the signed cookie
 * confirms at least the needed age (18 also covers 16+), otherwise the redirect to /age with
 * the current path and query in `next`, never cached.
 */
export function requireAge(c: Context, rating: Exclude<AgeRating, '0+'>, secret: string): Response | null {
  if (readAge(secret, getCookie(c, COOKIE)) >= NEEDED[rating]) return null;
  const url = new URL(c.req.url);
  // The redirect depends on the reader's cookie, so no cache may keep it.
  c.header('Cache-Control', 'private, no-store');
  return c.redirect(`/age?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
}

function AgeForm({ level, next }: { level: AgeLevel; next: string }) {
  return (
    <form method="post" action="/age">
      <input type="hidden" name="level" value={String(level)} />
      <input type="hidden" name="next" value={next} />
      <button type="submit">{`Мені є ${level}`}</button>
    </form>
  );
}

function AgePage({ next }: { next: string }) {
  return (
    <Layout title="Вміст для дорослих" noindex={true}>
      <article class="prose">
        <h1>Вміст для дорослих</h1>
        <p>
          Ця книжка має віковий рейтинг 16+ або 18+. Підтвердьте, що вам виповнилося стільки
          років, щоб читати чи завантажити її.
        </p>
        <div class="actions">
          <AgeForm level={16} next={next} />
          <AgeForm level={18} next={next} />
        </div>
        <p>
          <a href="/">Повернутися до каталогу</a>
        </p>
      </article>
    </Layout>
  );
}

/** The largest form POST /age reads; the form itself is well under 600 bytes. */
export const AGE_BODY_LIMIT = 2048;

/**
 * Whether a POST comes from this site's own page: `Sec-Fetch-Site` `same-origin` or `none`;
 * without that header, an `Origin` equal to the site's origin, or no `Origin` at all (old
 * clients send neither). `same-site` and every other value, a foreign or `null` Origin are
 * refused.
 */
export function fromThisSite(secFetchSite: string | undefined, origin: string | undefined, siteOrigin: string): boolean {
  if (secFetchSite !== undefined) return secFetchSite === 'same-origin' || secFetchSite === 'none';
  return origin === undefined || origin === siteOrigin;
}

export function registerAge(app: Hono, secret: string, publicBaseUrl: string): void {
  const siteOrigin = new URL(publicBaseUrl).origin;

  app.get('/age', (c) => renderPage(c, <AgePage next={safeNext(c.req.query('next'))} />));

  // The origin check comes before the body is read; a body over the limit (by Content-Length
  // or by the bytes of a stream) is the HTML 400.
  app.post(
    '/age',
    async (c, next) => {
      if (!fromThisSite(c.req.header('sec-fetch-site'), c.req.header('origin'), siteOrigin)) return renderForbidden(c);
      await next();
    },
    bodyLimit({ maxSize: AGE_BODY_LIMIT, onError: (c) => renderBadRequest(c) }),
    async (c) => {
      const body = await c.req.parseBody();
      const level = body.level === '16' ? 16 : body.level === '18' ? 18 : null;
      if (level === null) return renderBadRequest(c);
      // A confirmed 18 is never lowered to 16: the cookie stays as it is.
      if (readAge(secret, getCookie(c, COOKIE)) <= level) {
        c.header('Set-Cookie', `${COOKIE}=${signAge(secret, level)}; ${COOKIE_ATTRIBUTES}`);
      }
      return c.redirect(safeNext(body.next), 303);
    },
  );
}
