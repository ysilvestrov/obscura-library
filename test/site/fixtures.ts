import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { expect } from 'vitest';
import type { Manifest } from '../../src/storage/manifest-types.js';
import { makeManifest } from '../fixtures/manifest.js';
import { PUBLISH_TOKEN, type siteApp } from './app.js';

export type Site = ReturnType<typeof siteApp>;

export const read = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
export const EPUB = read('min.epub');
export const PDF = read('min.pdf');
const PNG = read('cover.png');

export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ref = (b: Uint8Array) => ({ sha256: sha(b), size: b.length });

/** sha256 of the cover every fixture book is published with (cover.png). */
export const COVER_SHA = sha(PNG);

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

/**
 * Publishes a book through the core's PUT /api/books/:id and returns its edition_id. `files`
 * replaces the default EPUB, PDF or cover bytes (the manifest refs follow them).
 */
export async function publish(site: Site, overrides: Partial<Manifest> = {}, files: Files = {}): Promise<string> {
  const id = nextId();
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
  expect(res.status).toBe(201);
  return id;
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
