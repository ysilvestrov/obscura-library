import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeManifest } from '../fixtures/manifest.js';
import { siteApp } from './app.js';
import { COVER_SHA, EPUB, PDF, publish, sha, type Site, unpublish } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const BASE = 'https://obscurabooks.com';

// The 0+ book gets its own EPUB bytes, so taking it down removes the file from disk.
const OPEN_EPUB = new Uint8Array([...EPUB, 0x0a]);

const TWO_SECTIONS = [
  {
    sections: [
      { title: 'Перший', paragraphs: [[{ text: 'Раз.' }]] },
      { title: 'Другий', paragraphs: [[{ text: 'Два.' }]] },
    ],
  },
];

// Every response body is read, so no file stream stays open (Windows cannot remove the
// temporary directory otherwise).
const get = async (url: string) => {
  const res = await site.app.request(url);
  await res.arrayBuffer();
  return { status: res.status, type: res.headers.get('content-type'), location: res.headers.get('location') };
};

const html = async (url: string) => (await site.app.request(url)).text();

// Site-relative addresses in href and src attributes (not protocol-relative ones), with
// the HTML escaping of & undone.
const links = (page: string) =>
  [...page.matchAll(/(?:href|src)="(\/(?!\/)[^"]*)"/g)].map((m) => (m[1] ?? '').replaceAll('&amp;', '&'));

describe('end to end: three published books', () => {
  it('serves every sitemap address, walks every link and forgets a taken-down book', async () => {
    const open = await publish(
      site,
      { title: 'Відкрита', age_rating: '0+', cycle_title: 'Ліси', cycle_number: 1, parts: makeManifest().parts },
      { epub: OPEN_EPUB },
    );
    const teen = await publish(site, {
      title: 'Підліткова',
      age_rating: '16+',
      cycle_title: 'Ліси',
      cycle_number: 2,
      parts: TWO_SECTIONS,
    });
    const adult = await publish(site, {
      title: 'Доросла',
      age_rating: '18+',
      authors: [{ display_name: 'Марта Коваль' }],
      genres: [{ code: 'love_contemporary', label_uk: 'Любовний роман', label_en: 'Romance' }],
    });

    // 1. The sitemap lists exactly these pages, and each is an HTML 200.
    const sitemap = await html('/sitemap.xml');
    const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => (m[1] ?? '').slice(BASE.length));
    const expectedLocs = [
      '/',
      '/about',
      '/authors',
      '/series',
      '/authors/andrii-yizhakevych',
      '/authors/marta-koval',
      '/authors/olena-shcherban',
      '/series/lisy',
      '/genres/love_contemporary',
      '/genres/thriller',
      '/genres/sf_fantasy',
      `/books/${open}`,
      `/books/${open}/read/1`,
      `/books/${open}/read/2`,
      `/books/${open}/read/3`,
      `/books/${open}/read/4`,
      `/books/${teen}`,
      `/books/${adult}`,
    ];
    expect(locs).toEqual(expectedLocs);
    const served = await Promise.all(locs.map(async (p) => [p, await get(p)] as const));
    expect(served.map(([p, r]) => [p, r.status, r.type])).toEqual(
      expectedLocs.map((p) => [p, 200, 'text/html; charset=UTF-8']),
    );

    // 2. Every site link on the catalogue, the series list and the three book pages is a 200,
    //    except the downloads of the 0+ book, which are 302s to its files, and the gated reader
    //    and download links of the 16+ and 18+ books, which are 302s to /age.
    const pages = ['/', '/series', `/books/${open}`, `/books/${teen}`, `/books/${adult}`];
    const hrefs = [...new Set((await Promise.all(pages.map(html))).flatMap(links))];
    const outcomes = await Promise.all(hrefs.map(async (p) => [p, await get(p)] as const));
    const notOk = Object.fromEntries(
      outcomes.filter(([, r]) => r.status !== 200).map(([p, r]) => [p, `${r.status} ${r.location}`]),
    );
    expect(notOk).toEqual({
      [`/books/${open}/download/epub`]: `302 /files/${sha(OPEN_EPUB)}.epub`,
      [`/books/${open}/download/pdf`]: `302 /files/${sha(PDF)}.pdf`,
      [`/books/${teen}/read/1`]: `302 /age?next=%2Fbooks%2F${teen}%2Fread%2F1`,
      [`/books/${teen}/read/2`]: `302 /age?next=%2Fbooks%2F${teen}%2Fread%2F2`,
      [`/books/${teen}/download/epub`]: `302 /age?next=%2Fbooks%2F${teen}%2Fdownload%2Fepub`,
      [`/books/${teen}/download/pdf`]: `302 /age?next=%2Fbooks%2F${teen}%2Fdownload%2Fpdf`,
      [`/books/${adult}/read/1`]: `302 /age?next=%2Fbooks%2F${adult}%2Fread%2F1`,
      [`/books/${adult}/download/epub`]: `302 /age?next=%2Fbooks%2F${adult}%2Fdownload%2Fepub`,
      [`/books/${adult}/download/pdf`]: `302 /age?next=%2Fbooks%2F${adult}%2Fdownload%2Fpdf`,
    });
    // The walk covered every link kind: navigation, lists, books, readers, files, covers, static
    // (a set: the order of hashes in the file names is not the point).
    // The static files' versions are pinned in static.test.ts; here only their shape counts.
    expect(new Set(hrefs.map((h) => h.replace(/\?v=[0-9a-f]{12}$/, '?v=<hash>')))).toEqual(new Set([
      '/',
      '/about',
      '/authors',
      '/authors/andrii-yizhakevych',
      '/authors/marta-koval',
      '/authors/olena-shcherban',
      `/books/${open}`,
      `/books/${open}/download/epub`,
      `/books/${open}/download/pdf`,
      `/books/${open}/read/1`,
      `/books/${open}/read/2`,
      `/books/${open}/read/3`,
      `/books/${open}/read/4`,
      `/books/${teen}`,
      `/books/${teen}/download/epub`,
      `/books/${teen}/download/pdf`,
      `/books/${teen}/read/1`,
      `/books/${teen}/read/2`,
      `/books/${adult}`,
      `/books/${adult}/download/epub`,
      `/books/${adult}/download/pdf`,
      `/books/${adult}/read/1`,
      `/covers/${COVER_SHA}.png`,
      '/genres/love_contemporary',
      '/genres/sf_fantasy',
      '/genres/thriller',
      '/series',
      '/series/lisy',
      '/static/ai-assisted.png?v=<hash>',
      '/static/apple-touch-icon.png?v=<hash>',
      '/static/favicon-32.png?v=<hash>',
      '/static/favicon.svg?v=<hash>',
      '/static/site.css?v=<hash>',
    ]));

    // 3. After DELETE, the 0+ book's page, reader and file are gone.
    await unpublish(site, open);
    expect((await get(`/books/${open}`)).status).toBe(404);
    expect((await get(`/books/${open}/read/1`)).status).toBe(404);
    expect((await get(`/files/${sha(OPEN_EPUB)}.epub`)).status).toBe(404);
    expect(fs.existsSync(site.files.path(sha(OPEN_EPUB), 'epub'))).toBe(false);
  });
});
