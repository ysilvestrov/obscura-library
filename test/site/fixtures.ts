import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { expect } from 'vitest';
import type { Manifest } from '../../src/storage/manifest-types.js';
import type { AssetVersions } from '../../src/site/layout.js';
import { makeManifest } from '../fixtures/manifest.js';
import { PUBLISH_TOKEN, type siteApp } from './app.js';

export type Site = ReturnType<typeof siteApp>;

// Made-up static file versions for page tests: the real ones, the files' hashes, are pinned
// in static.test.ts and only there.
export const MADE_UP_VERSIONS: AssetVersions = {
  'site.css': 'aaaaaaaaaaaa',
  'favicon.svg': 'bbbbbbbbbbbb',
  'favicon-32.png': 'cccccccccccc',
  'apple-touch-icon.png': 'dddddddddddd',
  'ai-manual.png': '111111111111',
  'ai-assisted.png': '222222222222',
  'ai-ai-edited.png': '333333333333',
  'ai-generated.png': '444444444444',
  'ai-unknown.png': '555555555555',
};

export const read = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
export const EPUB = read('min.epub');
export const PDF = read('min.pdf');
const PNG = read('cover.png');

export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ref = (b: Uint8Array) => ({ sha256: sha(b), size: b.length });

/** sha256 of the cover every fixture book is published with (cover.png). */
export const COVER_SHA = sha(PNG);

/** A secret other than the test env's, for signatures the site must refuse. */
export const S32 = 's'.repeat(32);
// HMAC-SHA256 of 'age_ok:<level>', computed once outside the production code:
//   printf '%s' 'age_ok:<level>' | openssl dgst -sha256 -hmac '<secret>'
// (cross-checked with node's crypto.createHmac for 's'×32 at 16). ENV is the test env's
// AGE_SECRET 'ef'×32 (app.ts).
export const SIG_S_16 = '9c7dfe8a6d9734265c8fb6eef4b885778911e3188e717def6e86a7982ad747b1';
export const SIG_S_18 = '8defae6332585b8362f4e8a69cfab0c1ea5bff5815c935464fc2b1800e62f9b0';
export const SIG_ENV_16 = 'a33714b9679961340364665f13c7d7f800531616ae11a3b305c76617adde49d0';
export const SIG_ENV_18 = 'b7151a557a64f1d7a504715621d2ffdd1e65866b5a1190a8e3e75839fb0ca7d2';

/** Valid age cookies for the test env, as a Cookie request header. */
export const COOKIE_16 = `age_ok=16.${SIG_ENV_16}`;
export const COOKIE_18 = `age_ok=18.${SIG_ENV_18}`;
/** 18 signed with 's'×32 instead of the site's secret. */
export const FOREIGN_18 = `age_ok=18.${SIG_S_18}`;

const auth = { authorization: `Bearer ${PUBLISH_TOKEN}` };

let counter = 0;
// Edition ids that pass the core's UUID check, in publication order.
const nextId = () => `00000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`;

// Unlike the core fixture, the default book has no series and neither «відьма» nor «місто»
// anywhere, so a search test sees only the words it puts in on purpose.
const NEUTRAL: Partial<Manifest> = {
  annotation: 'Коротка анотація.',
  cycle_title: undefined,
  cycle_number: undefined,
  parts: [{ sections: [{ title: 'Розділ 1', paragraphs: [[{ text: 'Звичайний текст.' }]] }] }],
};

export interface Files {
  epub?: Uint8Array;
  pdf?: Uint8Array;
  cover?: Uint8Array;
}

// Sends the core's PUT /api/books/:id with this manifest and these files; returns the status.
async function put(site: Site, id: string, overrides: Partial<Manifest>, files: Files): Promise<number> {
  const epub = files.epub ?? EPUB;
  const pdf = files.pdf ?? PDF;
  const cover = files.cover ?? PNG;
  const manifest = makeManifest({
    ...NEUTRAL,
    ...overrides,
    files: { epub: ref(epub), pdf: ref(pdf), cover: ref(cover) },
  });
  const form = new FormData();
  form.append('manifest', new Blob([JSON.stringify(manifest)], { type: 'application/json' }), 'manifest.json');
  form.append('epub', new Blob([epub]), 'book.epub');
  form.append('pdf', new Blob([pdf]), 'book.pdf');
  form.append('cover', new Blob([cover]), 'cover');
  site.tick();
  const res = await site.app.request(`/api/books/${id}`, { method: 'PUT', body: form, headers: auth });
  return res.status;
}

/**
 * Publishes a new book through the core's PUT /api/books/:id and returns its edition_id.
 * `files` replaces the default EPUB, PDF or cover bytes (the manifest refs follow them);
 * `id` replaces the next counter id.
 */
export async function publish(
  site: Site,
  overrides: Partial<Manifest> = {},
  files: Files = {},
  id: string = nextId(),
): Promise<string> {
  expect(await put(site, id, overrides, files)).toBe(201);
  return id;
}

/** Replaces a published book with a changed manifest (200 from the core). */
export async function republish(site: Site, id: string, overrides: Partial<Manifest>, files: Files = {}): Promise<void> {
  expect(await put(site, id, overrides, files)).toBe(200);
}

/** Takes a book down through the core's DELETE /api/books/:id. */
export async function unpublish(site: Site, id: string): Promise<void> {
  site.tick();
  const res = await site.app.request(`/api/books/${id}`, { method: 'DELETE', headers: auth });
  expect(res.status).toBe(204);
}

/** Card titles of a catalogue page, in page order. */
export function cardTitles(html: string): string[] {
  return [...html.matchAll(/<h3 class="card-title"><a href="\/books\/[^"]+">([^<]*)<\/a><\/h3>/g)].map((m) => m[1] ?? '');
}
