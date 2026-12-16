import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import type { AppDeps } from '../app.js';
import { registerBook } from './book.js';
import { registerCatalog } from './catalog.js';
import { registerDiscovery } from './discovery.js';
import { registerAge } from './age-gate.js';
import { registerFiles } from './files.js';
import { isCorePath, siteHeaders } from './headers.js';
import { AboutPage, renderNotFound, renderPage } from './pages.js';
import { registerReader } from './reader.js';
import { registerSeries } from './series.js';

// Compiled, this module is dist/site/index.js and the build copies public/ to dist/public,
// so the static files sit one directory up. Tests pass the repository's public/ instead.
export function publicDirFor(moduleUrl: string): string {
  return fileURLToPath(new URL('../public', moduleUrl));
}

// The only files /static serves: a fixed map, never a path built from the request.
const STATIC: ReadonlyMap<string, string> = new Map([
  ['site.css', 'text/css; charset=utf-8'],
  ['favicon.svg', 'image/svg+xml'],
]);

export function registerSite(app: Hono, deps: AppDeps): void {
  const publicDir = deps.publicDir ?? publicDirFor(import.meta.url);
  app.use('*', siteHeaders());

  app.get('/static/:name', async (c) => {
    const name = c.req.param('name');
    const type = STATIC.get(name);
    if (type === undefined) return renderNotFound(c);
    const body = await readFile(path.join(publicDir, name));
    return c.body(body, 200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
  });

  app.get('/about', (c) => renderPage(c, AboutPage({ contactEmail: deps.config.contactEmail })));

  registerCatalog(app, deps.db);
  registerSeries(app, deps.db);
  registerBook(app, deps.db, deps.config.publicBaseUrl);
  registerFiles(app, deps.db, deps.files, deps.config.ageSecret);
  registerReader(app, deps.db, deps.config.ageSecret);
  registerAge(app, deps.config.ageSecret, deps.config.publicBaseUrl);
  registerDiscovery(app, deps.db, deps.config.publicBaseUrl);

  app.notFound((c) => (isCorePath(c.req.path) ? c.text('404 Not Found', 404) : renderNotFound(c)));
}
