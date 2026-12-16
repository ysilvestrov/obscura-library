import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { Manifest } from '../../src/storage/manifest-types.js';
import { makeManifest } from '../fixtures/manifest.js';
import { PUBLISH_TOKEN, type siteApp } from './app.js';

export type Site = ReturnType<typeof siteApp>;

const read = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
const EPUB = read('min.epub');
const PDF = read('min.pdf');
const PNG = read('cover.png');

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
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
  files: { epub: ref(EPUB), pdf: ref(PDF), cover: ref(PNG) },
};

/** Publishes a book through the core's PUT /api/books/:id and returns its edition_id. */
export async function publish(site: Site, overrides: Partial<Manifest> = {}): Promise<string> {
  const id = nextId();
  const manifest = makeManifest({ ...NEUTRAL, ...overrides });
  const form = new FormData();
  form.append('manifest', new Blob([JSON.stringify(manifest)], { type: 'application/json' }), 'manifest.json');
  form.append('epub', new Blob([EPUB]), 'book.epub');
  form.append('pdf', new Blob([PDF]), 'book.pdf');
  form.append('cover', new Blob([PNG]), 'cover');
  site.tick();
  const res = await site.app.request(`/api/books/${id}`, { method: 'PUT', body: form, headers: auth });
  if (res.status !== 201) throw new Error(`publish failed: ${res.status} ${await res.text()}`);
  return id;
}

/** Takes a book down through the core's DELETE /api/books/:id. */
export async function unpublish(site: Site, id: string): Promise<void> {
  site.tick();
  const res = await site.app.request(`/api/books/${id}`, { method: 'DELETE', headers: auth });
  if (res.status !== 204) throw new Error(`unpublish failed: ${res.status}`);
}

/** Card titles of a catalogue page, in page order. */
export function cardTitles(html: string): string[] {
  return [...html.matchAll(/<h3 class="card-title"><a href="\/books\/[^"]+">([^<]*)<\/a><\/h3>/g)].map((m) => m[1] ?? '');
}
