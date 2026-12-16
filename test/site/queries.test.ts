import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ftsQuery, getAuthor, getBook, getGenre, listAuthors, listBooks, listGenres } from '../../src/site/queries.js';
import { siteApp } from './app.js';
import { COVER_SHA, publish, unpublish, type Site } from './fixtures.js';

describe('ftsQuery', () => {
  it('quotes each word as a prefix term and drops FTS syntax', () => {
    expect(ftsQuery('відьма "міст*" -NEAR(')).toBe('"відьма"* "міст"* "NEAR"*');
  });

  it('returns null without words', () => {
    expect(ftsQuery('  ')).toBe(null);
    expect(ftsQuery('')).toBe(null);
    expect(ftsQuery('"*-((')).toBe(null);
  });

  it('keeps the first 8 of 10 words', () => {
    expect(ftsQuery('a1 a2 a3 a4 a5 a6 a7 a8 a9 a10')).toBe('"a1"* "a2"* "a3"* "a4"* "a5"* "a6"* "a7"* "a8"*');
  });

  it('cuts a word of 50 letters to 40', () => {
    expect(ftsQuery('я'.repeat(50))).toBe(`"${'я'.repeat(40)}"*`);
  });

  it('keeps digits as words', () => {
    expect(ftsQuery('1984, рік')).toBe('"1984"* "рік"*');
  });
});

describe('queries over published books', () => {
  let site: Site;
  beforeEach(() => {
    site = siteApp();
  });
  afterEach(() => site.close());

  it('listBooks gives cards with authors in manifest order and the cover url', async () => {
    const id = await publish(site, {
      title: 'Книга',
      authors: [{ display_name: 'Ярема Бук' }, { display_name: 'Андрій Ліс' }],
      age_rating: '18+',
      ai_involvement: 'generated',
    });
    expect(listBooks(site.db, { page: 1 })).toEqual({
      total: 1,
      items: [
        {
          editionId: id,
          title: 'Книга',
          authors: [
            { slug: 'yarema-buk', name: 'Ярема Бук' },
            { slug: 'andrii-lis', name: 'Андрій Ліс' },
          ],
          ageRating: '18+',
          aiInvolvement: 'generated',
          coverUrl: `/covers/${COVER_SHA}.png`,
          series: null,
        },
      ],
    });
  });

  it('listBooks orders by newest publication without q', async () => {
    await publish(site, { title: 'Перша' });
    await publish(site, { title: 'Друга' });
    await publish(site, { title: 'Третя' });
    expect(listBooks(site.db, { page: 1 }).items.map((b) => b.title)).toEqual(['Третя', 'Друга', 'Перша']);
  });

  it('listBooks with q ranks by bm25: a title hit before a body hit', async () => {
    await publish(site, {
      title: 'Тиша',
      parts: [{ sections: [{ title: 'Р', paragraphs: [[{ text: 'Десь далеко жила ворона серед поля й лісу.' }]] }] }],
    });
    await publish(site, { title: 'Ворона' });
    await publish(site, { title: 'Інша' });
    const r = listBooks(site.db, { q: 'ворона', page: 1 });
    expect(r.total).toBe(2);
    expect(r.items.map((b) => b.title)).toEqual(['Ворона', 'Тиша']);
  });

  it('listBooks combines filters', async () => {
    await publish(site, { title: 'А', authors: [{ display_name: 'Ярема Бук' }], age_rating: '18+' });
    await publish(site, { title: 'Б', authors: [{ display_name: 'Ярема Бук' }], age_rating: '0+' });
    await publish(site, { title: 'В', authors: [{ display_name: 'Андрій Ліс' }], age_rating: '18+' });
    const r = listBooks(site.db, { author: 'yarema-buk', age: '18+', page: 1 });
    expect(r.items.map((b) => b.title)).toEqual(['А']);
    expect(r.total).toBe(1);
  });

  it('listBooks filters by genre code', async () => {
    await publish(site, { title: 'А', genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    await publish(site, { title: 'Б', genres: [{ code: 'romance', label_uk: 'Романтика', label_en: 'Romance' }] });
    expect(listBooks(site.db, { genre: 'horror', page: 1 }).items.map((b) => b.title)).toEqual(['А']);
  });

  it('listBooks on an empty library is empty', () => {
    expect(listBooks(site.db, { page: 1 })).toEqual({ items: [], total: 0 });
  });

  it('listAuthors counts books, sorts by name in Ukrainian order and skips authors without books', async () => {
    await publish(site, { authors: [{ display_name: 'Ярема Бук' }, { display_name: 'Іван Сон' }] });
    await publish(site, { authors: [{ display_name: 'Ярема Бук' }, { display_name: 'Андрій Ліс' }] });
    const gone = await publish(site, { authors: [{ display_name: 'Борис Сон' }] });
    await unpublish(site, gone);
    expect(listAuthors(site.db)).toEqual([
      { slug: 'andrii-lis', name: 'Андрій Ліс', books: 1 },
      { slug: 'ivan-son', name: 'Іван Сон', books: 1 },
      { slug: 'yarema-buk', name: 'Ярема Бук', books: 2 },
    ]);
  });

  it('getAuthor gives the author with books and null otherwise', async () => {
    await publish(site, { authors: [{ display_name: 'Ярема Бук' }] });
    const gone = await publish(site, { authors: [{ display_name: 'Борис Сон' }] });
    await unpublish(site, gone);
    expect(getAuthor(site.db, 'yarema-buk')).toEqual({ slug: 'yarema-buk', name: 'Ярема Бук' });
    expect(getAuthor(site.db, 'borys-son')).toBe(null);
    expect(getAuthor(site.db, 'nobody')).toBe(null);
  });

  it('listGenres counts books per code with the Ukrainian label, sorted by label', async () => {
    await publish(site, {
      genres: [
        { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' },
        { code: 'horror', label_uk: 'Жахи', label_en: 'Horror' },
      ],
    });
    await publish(site, { genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    expect(listGenres(site.db)).toEqual([
      { code: 'horror', label: 'Жахи', books: 2 },
      { code: 'thriller', label: 'Трилер', books: 1 },
    ]);
  });

  it('a blank label falls back to a real label of the code, then to the code itself', async () => {
    await publish(site, {
      genres: [
        { code: 'drama', label_uk: '  ', label_en: 'Drama' },
        { code: 'horror', label_uk: '', label_en: 'Horror' },
      ],
    });
    await publish(site, { genres: [{ code: 'drama', label_uk: 'Драма', label_en: 'Drama' }] });
    expect(listGenres(site.db)).toEqual([
      // The Ukrainian collation puts Cyrillic before Latin.
      { code: 'drama', label: 'Драма', books: 2 },
      { code: 'horror', label: 'horror', books: 1 },
    ]);
    expect(getGenre(site.db, 'drama')).toEqual({ code: 'drama', label: 'Драма' });
    expect(getGenre(site.db, 'horror')).toEqual({ code: 'horror', label: 'horror' });
    expect(getGenre(site.db, 'western')).toBe(null);
  });

  it('the book page names a genre by its canonical label, not by the book\'s own blank one', async () => {
    const id = await publish(site, { genres: [{ code: 'drama', label_uk: '', label_en: 'Drama' }] });
    await publish(site, { genres: [{ code: 'drama', label_uk: 'Drama', label_en: 'Drama' }] });
    expect(getBook(site.db, id)?.genres).toEqual([{ code: 'drama', label: 'Drama' }]);
  });

  it('the book page takes the smallest label of the code, as listGenres does', async () => {
    const id = await publish(site, { genres: [{ code: 'drama', label_uk: 'Трагедія', label_en: 'Drama' }] });
    await publish(site, { genres: [{ code: 'drama', label_uk: 'Драма', label_en: 'Drama' }] });
    expect(getBook(site.db, id)?.genres).toEqual([{ code: 'drama', label: 'Драма' }]);
  });

  it('a stored label of only tabs and line breaks counts as blank', async () => {
    const id = await publish(site, { genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    // The publish path trims labels; a row the previous release wrote may not be trimmed.
    site.db.prepare('update book_genres set label_uk = ?').run('\t\n\r\v\f ');
    expect(listGenres(site.db)).toEqual([{ code: 'horror', label: 'horror', books: 1 }]);
    expect(getGenre(site.db, 'horror')).toEqual({ code: 'horror', label: 'horror' });
    expect(getBook(site.db, id)?.genres).toEqual([{ code: 'horror', label: 'horror' }]);
  });

  it('a stored label padded with tabs and line breaks is shown trimmed', async () => {
    const id = await publish(site, { genres: [{ code: 'horror', label_uk: 'Жахи', label_en: 'Horror' }] });
    site.db.prepare('update book_genres set label_uk = ?').run('\t\nЖахи\n');
    expect(listGenres(site.db)).toEqual([{ code: 'horror', label: 'Жахи', books: 1 }]);
    expect(getBook(site.db, id)?.genres).toEqual([{ code: 'horror', label: 'Жахи' }]);
  });

  it('the book page shows the code for a blank label', async () => {
    const id = await publish(site, {
      genres: [
        { code: 'horror', label_uk: ' ', label_en: 'Horror' },
        { code: 'drama', label_uk: 'Драма', label_en: 'Drama' },
      ],
    });
    expect(getBook(site.db, id)?.genres).toEqual([
      { code: 'horror', label: 'horror' },
      { code: 'drama', label: 'Драма' },
    ]);
  });
});
