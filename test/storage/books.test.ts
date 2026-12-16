import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authorSlug, deleteBook, referencedFiles, replaceBook } from '../../src/storage/books.js';
import { openDb } from '../../src/storage/db.js';
import { COVER_SHA, EPUB_SHA, PDF_SHA, makeManifest } from '../fixtures/manifest.js';

const ID1 = '0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e';
const ID2 = '9a1c3e5f-7b2d-4c6e-8f1a-2b3c4d5e6f70';
const T1 = new Date('2026-12-01T10:00:00.000Z');
const T2 = new Date('2026-12-05T12:30:00.000Z');

let dir: string;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-lib-'));
  db = openDb(path.join(dir, 'library.db'));
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const rows = (sql: string, ...params: string[]) => db.prepare(sql).all(...params).map((r) => ({ ...r }));

describe('authorSlug (KMU-2010 rules)', () => {
  it.each([
    ['Алушта', 'alushta'],
    ['Андрій', 'andrii'],
    ['Борщагівка', 'borshchahivka'],
    ['Вінниця', 'vinnytsia'],
    ['Гадяч', 'hadiach'],
    ['Згорани', 'zghorany'],
    ['Розгон', 'rozghon'],
    ['Ґалаґан', 'galagan'],
    ['Єнакієве', 'yenakiieve'],
    ['Гаєвич', 'haievych'],
    ['Житомир', 'zhytomyr'],
    ['Йосипівка', 'yosypivka'],
    ['Стрий', 'stryi'],
    ['Їжакевич', 'yizhakevych'],
    ['Кадиївка', 'kadyivka'],
    ['Юрій', 'yurii'],
    ['Крюківка', 'kriukivka'],
    ['Яготин', 'yahotyn'],
    ['Костянтин', 'kostiantyn'],
    ['Знам’янка', 'znamianka'],
    ['Щербухи', 'shcherbukhy'],
    ['Харків', 'kharkiv'],
    ['Ціпки', 'tsipky'],
    ['Чернівці', 'chernivtsi'],
    ['Шостка', 'shostka'],
    ['Русь', 'rus'],
  ])('%s → %s', (name, slug) => {
    expect(authorSlug(name)).toBe(slug);
  });

  it('joins words with "-" and treats each word start separately', () => {
    expect(authorSlug('Олена  Щербань')).toBe('olena-shcherban');
    expect(authorSlug('Анна-Юлія Ярова')).toBe('anna-yuliia-yarova');
  });

  it('keeps latin letters and digits in lower case', () => {
    expect(authorSlug('Mary Shelley 2')).toBe('mary-shelley-2');
  });

  it('falls back to "author" when nothing is left', () => {
    expect(authorSlug(' — ! ')).toBe('author');
    expect(authorSlug('')).toBe('author');
  });
});

describe('replaceBook', () => {
  it('writes the book row and returns its timestamps', () => {
    expect(replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1)).toEqual({
      publishedAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(rows(
      `select edition_id, publisher_id, state, title, language, annotation, age_rating, ai_involvement, cycle_title, cycle_number, cover_sha, cover_ext, epub_sha, pdf_sha, word_count, published_at, updated_at, package_sha256
       from books`,
    )).toEqual([
      {
        edition_id: ID1,
        publisher_id: 'owner',
        state: 'published',
        title: 'Нічний ліс',
        language: 'uk',
        annotation: 'Історія про місто біля лісу.',
        age_rating: '16+',
        ai_involvement: 'assisted',
        cycle_title: 'Ліси',
        cycle_number: 2,
        cover_sha: COVER_SHA,
        cover_ext: 'jpg',
        epub_sha: EPUB_SHA,
        pdf_sha: PDF_SHA,
        word_count: 1234,
        published_at: '2026-12-01T10:00:00.000Z',
        updated_at: '2026-12-01T10:00:00.000Z',
        package_sha256: 'pkg1',
      },
    ]);
  });

  it('stores absent cycle fields as null', () => {
    replaceBook(db, ID1, makeManifest({ cycle_title: undefined, cycle_number: undefined }), 'pkg1', 'jpg', T1);
    expect(rows('select cycle_title, cycle_number from books')).toEqual([{ cycle_title: null, cycle_number: null }]);
  });

  it('writes four sections numbered through the book, with part titles', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(rows('select edition_id, part_position, part_title, position, title from sections order by position')).toEqual([
      { edition_id: ID1, part_position: 1, part_title: 'Частина перша', position: 1, title: 'Розділ 1' },
      { edition_id: ID1, part_position: 1, part_title: 'Частина перша', position: 2, title: 'Розділ 2' },
      { edition_id: ID1, part_position: 2, part_title: 'Частина друга', position: 3, title: 'Розділ 3' },
      { edition_id: ID1, part_position: 2, part_title: 'Частина друга', position: 4, title: 'Розділ 4' },
    ]);
  });

  it('stores the paragraphs of a section as JSON as given', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(rows('select body_json from sections where position = 3')).toEqual([
      { body_json: '[[{"text":"Прийшла "},{"text":"відьма","bold":true}]]' },
    ]);
  });

  it('stores a part without a title as null', () => {
    const m = makeManifest({ parts: [{ sections: [{ title: 'Один', paragraphs: [] }] }] });
    replaceBook(db, ID1, m, 'pkg1', 'jpg', T1);
    expect(rows('select part_position, part_title, position, body_json from sections')).toEqual([
      { part_position: 1, part_title: null, position: 1, body_json: '[]' },
    ]);
  });

  it('writes authors in manifest order with KMU slugs', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(
      rows(
        `select ba.position, a.display_name, a.slug from book_authors ba
         join authors a on a.id = ba.author_id where ba.edition_id = ? order by ba.position`,
        ID1,
      ),
    ).toEqual([
      { position: 1, display_name: 'Олена Щербань', slug: 'olena-shcherban' },
      { position: 2, display_name: 'Андрій Їжакевич', slug: 'andrii-yizhakevych' },
    ]);
  });

  it('writes genres', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(rows('select edition_id, code, label_uk, label_en from book_genres order by code')).toEqual([
      { edition_id: ID1, code: 'sf_fantasy', label_uk: 'Фентезі', label_en: 'Fantasy' },
      { edition_id: ID1, code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' },
    ]);
  });

  it('replaces the rows on republish, keeping published_at', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(replaceBook(db, ID1, makeManifest({ title: 'Ранковий ліс' }), 'pkg2', 'png', T2)).toEqual({
      publishedAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-05T12:30:00.000Z',
    });
    expect(rows('select title, cover_ext, package_sha256, published_at, updated_at from books')).toEqual([
      {
        title: 'Ранковий ліс',
        cover_ext: 'png',
        package_sha256: 'pkg2',
        published_at: '2026-12-01T10:00:00.000Z',
        updated_at: '2026-12-05T12:30:00.000Z',
      },
    ]);
    expect(rows('select count(*) as n from sections')).toEqual([{ n: 4 }]);
    expect(rows('select count(*) as n from book_authors')).toEqual([{ n: 2 }]);
    expect(rows('select count(*) as n from book_genres')).toEqual([{ n: 2 }]);
    expect(rows('select slug from authors order by id')).toEqual([
      { slug: 'olena-shcherban' },
      { slug: 'andrii-yizhakevych' },
    ]);
    expect(rows("select edition_id from search where search match 'Ранковий'")).toEqual([{ edition_id: ID1 }]);
    expect(rows("select edition_id from search where search match 'Нічний'")).toEqual([]);
  });

  it('finds the book by a word from a section text', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(rows("select edition_id from search where search match 'відьм*'")).toEqual([{ edition_id: ID1 }]);
  });

  it('finds a word split across formatting runs', () => {
    const m = makeManifest({
      parts: [
        {
          sections: [
            { title: 'Один', paragraphs: [[{ text: 'Прийшла ' }, { text: 'від' }, { text: 'ьма', bold: true }]] },
          ],
        },
      ],
    });
    replaceBook(db, ID1, m, 'pkg1', 'jpg', T1);
    expect(rows('select body from search')).toEqual([{ body: 'Прийшла відьма' }]);
    expect(rows("select edition_id from search where search match 'відьм*'")).toEqual([{ edition_id: ID1 }]);
  });

  it('indexes title, annotation, authors and body', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(rows('select title, annotation, authors, body from search')).toEqual([
      {
        title: 'Нічний ліс',
        annotation: 'Історія про місто біля лісу.',
        authors: 'Олена Щербань\nАндрій Їжакевич',
        body: 'Був вечір\nЙшов дощ.\nСвітло згасло.\nПрийшла відьма\nКінець.',
      },
    ]);
  });

  it('adds -2 and -3 to a slug taken by another author', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ authors: [{ display_name: 'Olena Shcherban' }] }), 'pkg2', 'jpg', T1);
    replaceBook(
      db,
      '11111111-2222-4333-8444-555555555555',
      makeManifest({ authors: [{ display_name: 'OLENA SHCHERBAN' }] }),
      'pkg3',
      'jpg',
      T1,
    );
    expect(rows('select display_name, slug from authors order by id')).toEqual([
      { display_name: 'Олена Щербань', slug: 'olena-shcherban' },
      { display_name: 'Андрій Їжакевич', slug: 'andrii-yizhakevych' },
      { display_name: 'Olena Shcherban', slug: 'olena-shcherban-2' },
      { display_name: 'OLENA SHCHERBAN', slug: 'olena-shcherban-3' },
    ]);
  });

  it('shares one author row between books with the same display name', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest(), 'pkg2', 'jpg', T1);
    expect(rows('select count(*) as n from authors')).toEqual([{ n: 2 }]);
    expect(rows('select count(*) as n from book_authors')).toEqual([{ n: 4 }]);
  });

  it('leaves the previous version intact when the transaction fails', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    const genre = { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' };
    const bad = makeManifest({ title: 'Інша', genres: [genre, genre] });
    expect(() => replaceBook(db, ID1, bad, 'pkg2', 'jpg', T2)).toThrow('UNIQUE constraint failed');
    expect(rows('select title, package_sha256, updated_at from books')).toEqual([
      { title: 'Нічний ліс', package_sha256: 'pkg1', updated_at: '2026-12-01T10:00:00.000Z' },
    ]);
    expect(rows('select count(*) as n from sections')).toEqual([{ n: 4 }]);
    expect(rows("select edition_id from search where search match 'Нічний'")).toEqual([{ edition_id: ID1 }]);
  });
});

describe('deleteBook', () => {
  it('removes every row of the book and reports whether it existed', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    expect(deleteBook(db, ID1)).toBe(true);
    expect(rows('select count(*) as n from books')).toEqual([{ n: 0 }]);
    expect(rows('select count(*) as n from sections')).toEqual([{ n: 0 }]);
    expect(rows('select count(*) as n from book_authors')).toEqual([{ n: 0 }]);
    expect(rows('select count(*) as n from book_genres')).toEqual([{ n: 0 }]);
    expect(rows('select count(*) as n from search')).toEqual([{ n: 0 }]);
    expect(deleteBook(db, ID1)).toBe(false);
  });

  it('keeps author rows and their slugs after the last book is deleted', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    deleteBook(db, ID1);
    expect(rows('select display_name, slug from authors order by id')).toEqual([
      { display_name: 'Олена Щербань', slug: 'olena-shcherban' },
      { display_name: 'Андрій Їжакевич', slug: 'andrii-yizhakevych' },
    ]);
    replaceBook(db, ID2, makeManifest({ authors: [{ display_name: 'Андрій Їжакевич' }] }), 'pkg2', 'jpg', T2);
    expect(
      rows('select a.slug from book_authors ba join authors a on a.id = ba.author_id where ba.edition_id = ?', ID2),
    ).toEqual([{ slug: 'andrii-yizhakevych' }]);
    expect(rows('select count(*) as n from authors')).toEqual([{ n: 2 }]);
  });

  it('keeps the rows of another book', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    replaceBook(db, ID2, makeManifest({ authors: [{ display_name: 'Олена Щербань' }] }), 'pkg2', 'jpg', T1);
    deleteBook(db, ID1);
    expect(rows('select edition_id from books')).toEqual([{ edition_id: ID2 }]);
    expect(rows('select count(*) as n from sections')).toEqual([{ n: 4 }]);
    expect(
      rows('select a.display_name from book_authors ba join authors a on a.id = ba.author_id order by ba.position'),
    ).toEqual([{ display_name: 'Олена Щербань' }]);
    expect(rows("select edition_id from search where search match 'відьм*'")).toEqual([{ edition_id: ID2 }]);
  });

  it('returns false for an unknown book', () => {
    expect(deleteBook(db, ID1)).toBe(false);
  });
});

describe('referencedFiles', () => {
  it('is empty for an empty library', () => {
    expect(referencedFiles(db)).toEqual(new Set());
  });

  it('names cover, epub and pdf with their extensions', () => {
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'png', T1);
    expect(referencedFiles(db)).toEqual(new Set([`${COVER_SHA}.png`, `${EPUB_SHA}.epub`, `${PDF_SHA}.pdf`]));
  });

  it('keeps a shared cover after the other book is deleted (Focus 2)', () => {
    const epub2 = '4'.repeat(64);
    const pdf2 = '5'.repeat(64);
    replaceBook(db, ID1, makeManifest(), 'pkg1', 'jpg', T1);
    const m2 = makeManifest({
      files: {
        epub: { sha256: epub2, size: 1 },
        pdf: { sha256: pdf2, size: 1 },
        cover: { sha256: COVER_SHA, size: 30 },
      },
    });
    replaceBook(db, ID2, m2, 'pkg2', 'jpg', T1);
    deleteBook(db, ID1);
    expect(referencedFiles(db)).toEqual(new Set([`${COVER_SHA}.jpg`, `${epub2}.epub`, `${pdf2}.pdf`]));
  });
});
