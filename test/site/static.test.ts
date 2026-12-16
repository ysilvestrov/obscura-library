import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { publicDirFor } from '../../src/site/index.js';
import { REPO_PUBLIC, siteApp } from './app.js';

const { app, close } = siteApp();
afterAll(close);

describe('GET /static/:name', () => {
  it('serves site.css without a version as public but revalidated', async () => {
    const res = await app.request('/static/site.css');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, no-cache');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe(fs.readFileSync(path.join(REPO_PUBLIC, 'site.css'), 'utf8'));
  });

  it('serves favicon.svg as SVG', async () => {
    const res = await app.request('/static/favicon.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('cache-control')).toBe('public, no-cache');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array(fs.readFileSync(path.join(REPO_PUBLIC, 'favicon.svg'))),
    );
  });

  // The one pin of the static files' versions: the first 12 hex of the sha256 of the
  // committed bytes, computed once outside the code (sha256sum public/site.css
  // public/favicon.svg). A change to site.css changes this test and only this test.
  it('pages link the static files by the hash of their bytes', async () => {
    const html = await (await app.request('/about')).text();
    expect(html).toContain('<link rel="stylesheet" href="/static/site.css?v=457ad850ee22"/>');
    expect(html).toContain('<link rel="icon" href="/static/favicon.svg?v=81c61d07076a" type="image/svg+xml"/>');
    const css = await app.request('/static/site.css?v=457ad850ee22');
    expect(css.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await css.text()).toBe(fs.readFileSync(path.join(REPO_PUBLIC, 'site.css'), 'utf8'));
    const icon = await app.request('/static/favicon.svg?v=81c61d07076a');
    await icon.arrayBuffer();
    expect(icon.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  // An old page asking for an old version gets today's bytes, which must not be cached for
  // a year under the old hash.
  it('a stale version serves the same bytes, revalidated', async () => {
    const res = await app.request('/static/site.css?v=000000000000');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, no-cache');
    expect(await res.text()).toBe(fs.readFileSync(path.join(REPO_PUBLIC, 'site.css'), 'utf8'));
  });

  it.each([
    '/static/../package.json',
    '/static/..%2Fpackage.json',
    '/static/x.js',
    '/static/',
    '/static/constructor',
    '/static/site.css.map',
  ])('%s is the HTML 404', async (url) => {
    const res = await app.request(url);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/html; charset=UTF-8');
  });
});

describe('publicDirFor', () => {
  it('puts public/ next to the compiled site/ directory', () => {
    const root = path.resolve('/srv/release');
    const moduleUrl = pathToFileURL(path.join(root, 'dist', 'site', 'index.js')).href;
    expect(publicDirFor(moduleUrl)).toBe(path.join(root, 'dist', 'public'));
  });
});

describe('the brand icon', () => {
  // sha256 of src/storygen/web/static/favicon.svg as committed in obscura-text-writer.
  it('is a byte copy of the Obscura favicon', () => {
    const bytes = fs.readFileSync(path.join(REPO_PUBLIC, 'favicon.svg'));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      '81c61d07076ada2b801786fa37747e91e900b85e8d596e32a3894ea3319287e4',
    );
  });
});

describe('site sources', () => {
  it('contain no inline style attribute and no script tag', () => {
    const dir = fileURLToPath(new URL('../../src/site', import.meta.url));
    const offenders = fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .map((name) => path.join(dir, name))
      .filter((file) => fs.statSync(file).isFile())
      .filter((file) => /style=|<script/i.test(fs.readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
