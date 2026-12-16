import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { listAuthors, listGenres, listSeries } from './queries.js';

// SITE-004: robots.txt and sitemap.xml. Both are rebuilt from the database on every request
// and cached for an hour by Cloudflare and browsers.
const CACHE = 'public, max-age=3600';

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (s: string) => s.replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch] ?? ch);

/** robots.txt: everything is allowed except /age, gated downloads and 16+/18+ readers. */
export function robotsTxt(db: DatabaseSync, base: string): string {
  const gated = db
    .prepare(`select edition_id from books where age_rating in ('16+', '18+') order by edition_id`)
    .all()
    .map((r) => `Disallow: /books/${String(r.edition_id)}/read/`);
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /age',
    'Disallow: /books/*/download/',
    ...gated,
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

/**
 * sitemap.xml: the fixed pages, then authors, series and genres in the order their lists
 * show them, then every book by edition_id with the date of its updated_at as lastmod, each 0+ book
 * followed by its chapters. 16+/18+ chapters are behind the age gate and are left out.
 */
export function sitemapXml(db: DatabaseSync, base: string): string {
  const paths: { path: string; lastmod?: string }[] = [
    { path: '/' },
    { path: '/about' },
    { path: '/authors' },
    { path: '/series' },
    ...listAuthors(db).map((a) => ({ path: `/authors/${a.slug}` })),
    ...listSeries(db).map((s) => ({ path: `/series/${s.slug}` })),
    ...listGenres(db).map((g) => ({ path: `/genres/${encodeURIComponent(g.code)}` })),
  ];
  const books = db
    .prepare(
      `select b.edition_id, b.age_rating, b.updated_at,
         (select count(*) from sections s where s.edition_id = b.edition_id) as sections
       from books b order by b.edition_id`,
    )
    .all();
  for (const b of books) {
    const id = String(b.edition_id);
    // lastmod is the date (YYYY-MM-DD) of updated_at, an ISO timestamp.
    paths.push({ path: `/books/${id}`, lastmod: String(b.updated_at).slice(0, 10) });
    const chapters = b.age_rating === '0+' ? Number(b.sections) : 0;
    for (let n = 1; n <= chapters; n++) paths.push({ path: `/books/${id}/read/${n}` });
  }
  const urls = paths.map(({ path, lastmod }) => {
    const mod = lastmod === undefined ? '' : `<lastmod>${xml(lastmod)}</lastmod>`;
    return `<url><loc>${xml(base + path)}</loc>${mod}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

export function registerDiscovery(app: Hono, db: DatabaseSync, publicBaseUrl: string): void {
  const base = publicBaseUrl.replace(/\/+$/, '');
  app.get('/robots.txt', (c) =>
    c.body(robotsTxt(db, base), 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': CACHE }),
  );
  app.get('/sitemap.xml', (c) =>
    c.body(sitemapXml(db, base), 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': CACHE }),
  );
}
