import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from './db.js';
import type { Manifest } from './manifest-types.js';
import { seriesOf } from './series.js';
import { transliterate } from './slug.js';

export type CoverExt = 'jpg' | 'png';

/** Lower-case slug of a display name: KMU-2010 transliteration, words joined by "-". */
export function authorSlug(name: string): string {
  const slug = transliterate(name);
  return slug === '' ? 'author' : slug;
}

function authorId(db: DatabaseSync, displayName: string): number {
  const found = db.prepare('select id from authors where display_name = ? order by id limit 1').get(displayName);
  if (found) return Number(found.id);
  const base = authorSlug(displayName);
  const taken = db.prepare('select 1 from authors where slug = ?');
  let slug = base;
  for (let n = 2; taken.get(slug); n++) slug = `${base}-${n}`;
  const r = db.prepare('insert into authors (slug, display_name) values (?, ?)').run(slug, displayName);
  return Number(r.lastInsertRowid);
}

function deleteRows(db: DatabaseSync, editionId: string): void {
  db.prepare('delete from sections where edition_id = ?').run(editionId);
  db.prepare('delete from book_authors where edition_id = ?').run(editionId);
  db.prepare('delete from book_genres where edition_id = ?').run(editionId);
  db.prepare('delete from search where edition_id = ?').run(editionId);
  db.prepare('delete from series_search where edition_id = ?').run(editionId);
}

// Author rows are never deleted, even without books: a slug, once given, stays with
// its author (stable author URLs). The site lists only authors with at least one book.

/**
 * Replaces every row of a book in one transaction (PUBLISH-001). `published_at` is
 * kept from the first publication; `updated_at` becomes `now`.
 */
export function replaceBook(
  db: DatabaseSync,
  editionId: string,
  m: Manifest,
  packageSha: string,
  coverExt: CoverExt,
  now: Date,
): { publishedAt: string; updatedAt: string } {
  const updatedAt = now.toISOString();
  const series = seriesOf(m.cycle_title);
  return inTransaction(db, () => {
    deleteRows(db, editionId);
    db.prepare(
      `insert into books (edition_id, publisher_id, state, title, language, annotation, age_rating,
         ai_involvement, cycle_title, cycle_number, cycle_slug, cover_sha, cover_ext, epub_sha, pdf_sha, word_count,
         published_at, updated_at, package_sha256)
       values (?, 'owner', 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict (edition_id) do update set
         title = excluded.title, language = excluded.language, annotation = excluded.annotation,
         age_rating = excluded.age_rating, ai_involvement = excluded.ai_involvement,
         cycle_title = excluded.cycle_title, cycle_number = excluded.cycle_number,
         cycle_slug = excluded.cycle_slug,
         cover_sha = excluded.cover_sha, cover_ext = excluded.cover_ext, epub_sha = excluded.epub_sha,
         pdf_sha = excluded.pdf_sha, word_count = excluded.word_count, updated_at = excluded.updated_at,
         package_sha256 = excluded.package_sha256`,
    ).run(
      editionId,
      m.title,
      m.language,
      m.annotation,
      m.age_rating,
      m.ai_involvement,
      // Stored trimmed, like the series title; a blank one stays blank (no series).
      m.cycle_title === undefined ? null : m.cycle_title.trim(),
      m.cycle_number ?? null,
      series?.slug ?? null,
      m.files.cover.sha256,
      coverExt,
      m.files.epub.sha256,
      m.files.pdf.sha256,
      m.word_count,
      updatedAt,
      updatedAt,
      packageSha,
    );

    const addAuthor = db.prepare('insert into book_authors (edition_id, position, author_id) values (?, ?, ?)');
    m.authors.forEach((a, i) => addAuthor.run(editionId, i + 1, authorId(db, a.display_name)));

    const addGenre = db.prepare('insert into book_genres (edition_id, code, label_uk, label_en) values (?, ?, ?, ?)');
    for (const g of m.genres) addGenre.run(editionId, g.code, g.label_uk, g.label_en);

    const addSection = db.prepare(
      `insert into sections (edition_id, part_position, part_title, position, title, body_json)
       values (?, ?, ?, ?, ?, ?)`,
    );
    const bodies: string[] = [];
    let position = 0;
    m.parts.forEach((part, p) => {
      for (const section of part.sections) {
        position += 1;
        addSection.run(editionId, p + 1, part.title ?? null, position, section.title, JSON.stringify(section.paragraphs));
        bodies.push(section.paragraphs.map((para) => para.map((run) => run.text).join('')).join('\n'));
      }
    });

    db.prepare('insert into search (title, annotation, authors, body, edition_id) values (?, ?, ?, ?, ?)').run(
      m.title,
      m.annotation,
      m.authors.map((a) => a.display_name).join('\n'),
      bodies.join('\n'),
      editionId,
    );

    if (series !== null) {
      db.prepare('insert into series_search (cycle_title, edition_id) values (?, ?)').run(series.title, editionId);
    }

    const row = db.prepare('select published_at from books where edition_id = ?').get(editionId);
    return { publishedAt: String(row?.published_at), updatedAt };
  });
}

/** Removes a book and all its rows (PUBLISH-002). Returns false for an unknown book. */
export function deleteBook(db: DatabaseSync, editionId: string): boolean {
  return inTransaction(db, () => {
    deleteRows(db, editionId);
    const r = db.prepare('delete from books where edition_id = ?').run(editionId);
    return Number(r.changes) > 0;
  });
}

/** File names `<sha>.<ext>` that some book still references. */
export function referencedFiles(db: DatabaseSync): Set<string> {
  const names = new Set<string>();
  for (const r of db.prepare('select cover_sha, cover_ext, epub_sha, pdf_sha from books').all()) {
    names.add(`${String(r.cover_sha)}.${String(r.cover_ext)}`);
    names.add(`${String(r.epub_sha)}.epub`);
    names.add(`${String(r.pdf_sha)}.pdf`);
  }
  return names;
}
