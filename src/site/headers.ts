import type { MiddlewareHandler } from 'hono';

// SITE-001: no inline scripts or styles anywhere on the site, so the policy allows only
// same-origin styles and images and no scripts at all.
export const CSP = [
  "default-src 'self'",
  "img-src 'self'",
  "style-src 'self'",
  "script-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// The publish API and /health belong to the core: their responses (JSON, plain 404) and
// headers stay as they were before the site existed.
export function isCorePath(path: string): boolean {
  return path === '/health' || path === '/api' || path.startsWith('/api/');
}

export function siteHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (isCorePath(c.req.path)) return;
    c.res.headers.set('Content-Security-Policy', CSP);
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (c.res.headers.get('Content-Type')?.startsWith('text/html')) {
      c.res.headers.set('Cache-Control', 'private, no-cache');
    }
  };
}
