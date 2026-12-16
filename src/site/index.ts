import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
import { type AssetVersions, setAssetVersions } from './layout.js';
import { AboutPage, renderNotFound, renderPage } from './pages.js';
import { registerReader } from './reader.js';
import { registerSeries } from './series.js';

// Compiled, this module is dist/site/index.js and the build copies public/ to dist/public,
// so the static files sit one directory up. Tests pass the repository's public/ instead.
export function publicDirFor(moduleUrl: string): string {
  return fileURLToPath(new URL('../public', moduleUrl));
}

// The only files /static serves: a fixed map, never a path built from the request.
const STATIC_TYPES: Readonly<Record<keyof AssetVersions, string>> = {
  'site.css': 'text/css; charset=utf-8',
  'favicon.svg': 'image/svg+xml',
};

// Pages link each file as /static/<name>?v=<first 12 hex of its sha256>, so a changed file
// gets a new address and any one address can be cached for a year.
const STATIC_CACHE = 'public, max-age=31536000, immutable';

interface StaticFile {
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

// Reads each static file once, at startup: the bytes served are the bytes hashed.
function loadStatic(publicDir: string): { files: ReadonlyMap<string, StaticFile>; versions: AssetVersions } {
  const files = new Map<string, StaticFile>();
  const version = (name: keyof AssetVersions) => {
    const bytes = new Uint8Array(readFileSync(path.join(publicDir, name)));
    files.set(name, { type: STATIC_TYPES[name], bytes });
    return createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  };
  return { versions: { 'site.css': version('site.css'), 'favicon.svg': version('favicon.svg') }, files };
}

export function registerSite(app: Hono, deps: AppDeps): void {
  const publicDir = deps.publicDir ?? publicDirFor(import.meta.url);
  const statics = loadStatic(publicDir);
  setAssetVersions(statics.versions);
  app.use('*', siteHeaders());

  app.get('/static/:name', (c) => {
    const file = statics.files.get(c.req.param('name'));
    if (file === undefined) return renderNotFound(c);
    return c.body(file.bytes, 200, { 'Content-Type': file.type, 'Cache-Control': STATIC_CACHE });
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
