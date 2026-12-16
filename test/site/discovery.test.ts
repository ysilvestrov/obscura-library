import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeManifest } from '../fixtures/manifest.js';
import { ENV, siteApp } from './app.js';
import { publish, republish, unpublish, type Site } from './fixtures.js';

let site: Site;
beforeEach(() => {
  site = siteApp();
});
afterEach(() => site.close());

const get = async (s: Site, url: string) => {
  const res = await s.app.request(url);
  return {
    status: res.status,
    type: res.headers.get('content-type'),
    cache: res.headers.get('cache-control'),
    body: await res.text(),
  };
};

// Two sections in one untitled part, for a gated book.
const TWO_SECTIONS = [
  {
    sections: [
      { title: 'Перший', paragraphs: [[{ text: 'Раз.' }]] },
      { title: 'Другий', paragraphs: [[{ text: 'Два.' }]] },
    ],
  },
];

describe('GET /robots.txt', () => {
  it('disallows the reader of an 18+ book and only of it', async () => {
    await publish(site, { age_rating: '0+' });
    const adult = await publish(site, { age_rating: '18+' });
    const res = await get(site, '/robots.txt');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/plain; charset=utf-8');
    expect(res.cache).toBe('public, max-age=3600');
    expect(res.body).toBe(
      'User-agent: *\n' +
        'Allow: /\n' +
        'Disallow: /age\n' +
        'Disallow: /books/*/download/\n' +
        `Disallow: /books/${adult}/read/\n` +
        'Sitemap: https://obscurabooks.com/sitemap.xml\n',
    );
  });

  it('lists 16+ and 18+ readers by edition_id, not by publication', async () => {
    const late = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await publish(site, { age_rating: '18+' }, {}, late);
    const early = await publish(site, { age_rating: '16+' });
    await publish(site, { age_rating: '0+' });
    expect((await get(site, '/robots.txt')).body).toBe(
      'User-agent: *\n' +
        'Allow: /\n' +
        'Disallow: /age\n' +
        'Disallow: /books/*/download/\n' +
        `Disallow: /books/${early}/read/\n` +
        `Disallow: /books/${late}/read/\n` +
        'Sitemap: https://obscurabooks.com/sitemap.xml\n',
    );
  });

  it('has no book lines for an empty library and no double slash after a trailing-slash base', async () => {
    const other = siteApp({ ...ENV, PUBLIC_BASE_URL: 'https://obscurabooks.com/' });
    const res = await get(other, '/robots.txt');
    other.close();
    expect(res.body).toBe(
      'User-agent: *\n' +
        'Allow: /\n' +
        'Disallow: /age\n' +
        'Disallow: /books/*/download/\n' +
        'Sitemap: https://obscurabooks.com/sitemap.xml\n',
    );
  });
});

describe('GET /sitemap.xml', () => {
  it('lists the open pages: books, chapters of 0+ only, authors, series and genres', async () => {
    const open = await publish(site, {
      age_rating: '0+',
      cycle_title: 'Ліси',
      cycle_number: 2,
      parts: makeManifest().parts,
    });
    const adult = await publish(site, {
      age_rating: '18+',
      authors: [{ display_name: 'Марта Коваль' }],
      genres: [{ code: 'love_contemporary', label_uk: 'Любовний роман', label_en: 'Romance' }],
      cycle_title: 'Відьми Міста',
      parts: TWO_SECTIONS,
    });
    const res = await get(site, '/sitemap.xml');
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/xml; charset=utf-8');
    expect(res.cache).toBe('public, max-age=3600');
    const B = 'https://obscurabooks.com';
    expect(res.body).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<url><loc>${B}/</loc></url>\n` +
        `<url><loc>${B}/about</loc></url>\n` +
        `<url><loc>${B}/authors</loc></url>\n` +
        `<url><loc>${B}/series</loc></url>\n` +
        `<url><loc>${B}/authors/andrii-yizhakevych</loc></url>\n` +
        `<url><loc>${B}/authors/marta-koval</loc></url>\n` +
        `<url><loc>${B}/authors/olena-shcherban</loc></url>\n` +
        `<url><loc>${B}/series/vidmy-mista</loc></url>\n` +
        `<url><loc>${B}/series/lisy</loc></url>\n` +
        `<url><loc>${B}/genres/love_contemporary</loc></url>\n` +
        `<url><loc>${B}/genres/thriller</loc></url>\n` +
        `<url><loc>${B}/genres/sf_fantasy</loc></url>\n` +
        `<url><loc>${B}/books/${open}</loc><lastmod>1970-01-01</lastmod></url>\n` +
        `<url><loc>${B}/books/${open}/read/1</loc></url>\n` +
        `<url><loc>${B}/books/${open}/read/2</loc></url>\n` +
        `<url><loc>${B}/books/${open}/read/3</loc></url>\n` +
        `<url><loc>${B}/books/${open}/read/4</loc></url>\n` +
        `<url><loc>${B}/books/${adult}</loc><lastmod>1970-01-01</lastmod></url>\n` +
        '</urlset>\n',
    );
  });

  it('gives lastmod from updated_at, not published_at', async () => {
    const id = await publish(site, { age_rating: '16+' });
    site.tick(24 * 60 * 60 * 1000); // published on 1970-01-01, updated on 1970-01-02
    await republish(site, id, { age_rating: '16+', annotation: 'Нова анотація.' });
    const B = 'https://obscurabooks.com';
    expect((await get(site, '/sitemap.xml')).body).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<url><loc>${B}/</loc></url>\n` +
        `<url><loc>${B}/about</loc></url>\n` +
        `<url><loc>${B}/authors</loc></url>\n` +
        `<url><loc>${B}/series</loc></url>\n` +
        `<url><loc>${B}/authors/andrii-yizhakevych</loc></url>\n` +
        `<url><loc>${B}/authors/olena-shcherban</loc></url>\n` +
        `<url><loc>${B}/genres/thriller</loc></url>\n` +
        `<url><loc>${B}/genres/sf_fantasy</loc></url>\n` +
        `<url><loc>${B}/books/${id}</loc><lastmod>1970-01-02</lastmod></url>\n` +
        '</urlset>\n',
    );
  });

  it('drops a book, its chapters, authors and genres after it is taken down', async () => {
    const id = await publish(site, { age_rating: '0+', cycle_title: 'Ліси' });
    await unpublish(site, id);
    expect((await get(site, '/sitemap.xml')).body).toBe(EMPTY_SITEMAP('https://obscurabooks.com'));
  });

  it('URL-encodes a genre code and XML-escapes every address', async () => {
    const other = siteApp({ ...ENV, PUBLIC_BASE_URL: 'https://obscurabooks.com/a&b/' });
    const id = await publish(other, {
      age_rating: '16+',
      authors: [{ display_name: 'Ія' }],
      genres: [{ code: "o'k <&>", label_uk: 'Дивний', label_en: 'Odd' }],
    });
    const res = await get(other, '/sitemap.xml');
    other.close();
    const B = 'https://obscurabooks.com/a&amp;b';
    expect(res.body).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<url><loc>${B}/</loc></url>\n` +
        `<url><loc>${B}/about</loc></url>\n` +
        `<url><loc>${B}/authors</loc></url>\n` +
        `<url><loc>${B}/series</loc></url>\n` +
        `<url><loc>${B}/authors/iia</loc></url>\n` +
        `<url><loc>${B}/genres/o&apos;k%20%3C%26%3E</loc></url>\n` +
        `<url><loc>${B}/books/${id}</loc><lastmod>1970-01-01</lastmod></url>\n` +
        '</urlset>\n',
    );
  });

  it('lists only the fixed pages for an empty library', async () => {
    expect((await get(site, '/sitemap.xml')).body).toBe(EMPTY_SITEMAP('https://obscurabooks.com'));
  });
});

function EMPTY_SITEMAP(base: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `<url><loc>${base}/</loc></url>\n` +
    `<url><loc>${base}/about</loc></url>\n` +
    `<url><loc>${base}/authors</loc></url>\n` +
    `<url><loc>${base}/series</loc></url>\n` +
    '</urlset>\n'
  );
}
