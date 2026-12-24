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
import { type AssetVersions, STATIC_NAMES, type StaticName, setAssetVersions } from './layout.js';
import { AboutPage, renderNotFound, renderPage } from './pages.js';
import { registerReader } from './reader.js';
import { registerSeries } from './series.js';
import { createCountVisit } from './visit.js';

// Compiled, this module is dist/site/index.js and the build copies public/ to dist/public,
// so the static files sit one directory up. Tests pass the repository's public/ instead.
export function publicDirFor(moduleUrl: string): string {
  return fileURLToPath(new URL('../public', moduleUrl));
}

// The only files /static serves: a fixed map, never a path built from the request.
const STATIC_TYPES: Readonly<Record<StaticName, string>> = {
  'site.css': 'text/css; charset=utf-8',
  'favicon.svg': 'image/svg+xml',
  'favicon-32.png': 'image/png',
  'apple-touch-icon.png': 'image/png',
  'ai-manual.png': 'image/png',
  'ai-assisted.png': 'image/png',
  'ai-ai-edited.png': 'image/png',
  'ai-generated.png': 'image/png',
  'ai-unknown.png': 'image/png',
};

// Pages link each file as /static/<name>?v=<first 12 hex of its sha256>, so a changed file
// gets a new address and that address can be cached for a year. Any other address of the
// file (no v, or the v of another release) gets today's bytes revalidated, so they never sit
// in a cache under a hash they do not have.
const VERSIONED_CACHE = 'public, max-age=31536000, immutable';
const UNVERSIONED_CACHE = 'public, no-cache';

interface StaticFile {
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
  version: string;
}

// Reads each static file once, at startup: the bytes served are the bytes hashed.
function loadStatic(publicDir: string): { files: ReadonlyMap<string, StaticFile>; versions: AssetVersions } {
  const files = new Map<string, StaticFile>();
  const versions = {} as Record<StaticName, string>;
  for (const name of STATIC_NAMES) {
    const bytes = new Uint8Array(readFileSync(path.join(publicDir, name)));
    const v = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    files.set(name, { type: STATIC_TYPES[name], bytes, version: v });
    versions[name] = v;
  }
  return { versions, files };
}

export function registerSite(app: Hono, deps: AppDeps): void {
  const publicDir = deps.publicDir ?? publicDirFor(import.meta.url);
  const statics = loadStatic(publicDir);
  setAssetVersions(statics.versions);
  app.use('*', siteHeaders());

  app.get('/static/:name', (c) => {
    const file = statics.files.get(c.req.param('name'));
    if (file === undefined) return renderNotFound(c);
    const cache = c.req.query('v') === file.version ? VERSIONED_CACHE : UNVERSIONED_CACHE;
    return c.body(file.bytes, 200, { 'Content-Type': file.type, 'Cache-Control': cache });
  });

  app.get('/about', (c) => renderPage(c, AboutPage({ contactEmail: deps.config.contactEmail })));

  const count = createCountVisit(deps);
  registerCatalog(app, deps.db);
  registerSeries(app, deps.db);
  registerBook(app, deps.db, deps.config.publicBaseUrl, count);
  registerFiles(app, deps.db, deps.files, deps.config.ageSecret, count);
  registerReader(app, deps.db, deps.config.ageSecret, deps.config.publicBaseUrl, count);
  registerAge(app, deps.config.ageSecret, deps.config.publicBaseUrl);
  registerDiscovery(app, deps.db, deps.config.publicBaseUrl);

  app.notFound((c) => (isCorePath(c.req.path) ? c.text('404 Not Found', 404) : renderNotFound(c)));
}
