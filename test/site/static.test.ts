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

  it.each([
    ['favicon.svg', 'image/svg+xml'],
    ['favicon-32.png', 'image/png'],
    ['apple-touch-icon.png', 'image/png'],
    ['ai-manual.png', 'image/png'],
    ['ai-assisted.png', 'image/png'],
    ['ai-ai-edited.png', 'image/png'],
    ['ai-generated.png', 'image/png'],
    ['ai-unknown.png', 'image/png'],
  ])('serves %s without a version as %s, public but revalidated', async (name, type) => {
    const res = await app.request(`/static/${name}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(type);
    expect(res.headers.get('cache-control')).toBe('public, no-cache');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(fs.readFileSync(path.join(REPO_PUBLIC, name))));
  });

  // The one pin of the static files' versions: the first 12 hex of the sha256 of the
  // committed bytes, computed once outside the code (sha256sum public/*). A change to a
  // static file changes this table and only this table.
  it.each([
    ['site.css', '?v=a3b3b3533abb'],
    ['favicon.svg', '?v=16d6b254a92a'],
    ['favicon-32.png', '?v=cbf276310eda'],
    ['apple-touch-icon.png', '?v=0d8af4e4e479'],
    ['ai-manual.png', '?v=745bf9859f99'],
    ['ai-assisted.png', '?v=46391d7ba6af'],
    ['ai-ai-edited.png', '?v=25e2148c0c43'],
    ['ai-generated.png', '?v=c6d04c134a74'],
    ['ai-unknown.png', '?v=dc7b4016eff6'],
  ])('%s at its current version%s is cached for a year', async (name, query) => {
    const res = await app.request(`/static/${name}${query}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(fs.readFileSync(path.join(REPO_PUBLIC, name))));
  });

  it('pages link the stylesheet and the icons by the hash of their bytes', async () => {
    const html = await (await app.request('/about')).text();
    expect(html).toContain(
      '<link rel="stylesheet" href="/static/site.css?v=a3b3b3533abb"/>' +
        '<link rel="icon" href="/static/favicon.svg?v=16d6b254a92a" type="image/svg+xml"/>' +
        '<link rel="icon" href="/static/favicon-32.png?v=cbf276310eda" type="image/png" sizes="32x32"/>' +
        '<link rel="apple-touch-icon" href="/static/apple-touch-icon.png?v=0d8af4e4e479"/>',
    );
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
    '/static/ai-edited.png',
    '/static/ai-ai_edited.png',
    '/static/favicon.png',
    '/static/ai-manual.svg',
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
  // sha256 of the library icon the owner supplied on 2026-12-17 (obscura-library-icon.svg).
  it('is a byte copy of the owner’s library icon', () => {
    const bytes = fs.readFileSync(path.join(REPO_PUBLIC, 'favicon.svg'));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      '16d6b254a92ab6c02c196be254944a71376b3e79dcc3f4d98f13d26f8bca3549',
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
