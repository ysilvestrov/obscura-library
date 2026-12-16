import type { DatabaseSync } from 'node:sqlite';
import type { Manifest } from './manifest-types.js';

export type CoverExt = 'jpg' | 'png';

// Ukrainian → Latin, Cabinet of Ministers Resolution No. 55 (2010). The second form
// is used at the start of a word.
const KMU: Record<string, readonly [string, string?]> = {
  а: ['a'], б: ['b'], в: ['v'], г: ['h'], ґ: ['g'], д: ['d'], е: ['e'], є: ['ie', 'ye'],
  ж: ['zh'], з: ['z'], и: ['y'], і: ['i'], ї: ['i', 'yi'], й: ['i', 'y'], к: ['k'], л: ['l'],
  м: ['m'], н: ['n'], о: ['o'], п: ['p'], р: ['r'], с: ['s'], т: ['t'], у: ['u'], ф: ['f'],
  х: ['kh'], ц: ['ts'], ч: ['ch'], ш: ['sh'], щ: ['shch'], ь: [''], ю: ['iu', 'yu'], я: ['ia', 'ya'],
};
const APOSTROPHES = new Set(["'", '’', 'ʼ', '`']);

/** Lower-case slug of a display name: KMU-2010 transliteration, words joined by "-". */
export function authorSlug(name: string): string {
  const s = name.toLowerCase();
  let out = '';
  let wordStart = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (APOSTROPHES.has(ch)) continue;
    const kmu = KMU[ch];
    if (kmu) {
      out += ch === 'г' && s.charAt(i - 1) === 'з' ? 'gh' : wordStart ? (kmu[1] ?? kmu[0]) : kmu[0];
      wordStart = false;
      continue;
    }
    const latin = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (/^[a-z0-9]$/.test(latin)) {
      out += latin;
      wordStart = false;
      continue;
    }
    out += '-';
    wordStart = true;
  }
  const slug = out.replace(/-+/g, '-').replace(/^-|-$/g, '');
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

function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('begin immediate');
  try {
    const result = fn();
    db.exec('commit');
    return result;
  } catch (err) {
    db.exec('rollback');
    throw err;
  }
}

function deleteRows(db: DatabaseSync, editionId: string): void {
  db.prepare('delete from sections where edition_id = ?').run(editionId);
  db.prepare('delete from book_authors where edition_id = ?').run(editionId);
  db.prepare('delete from book_genres where edition_id = ?').run(editionId);
  db.prepare('delete from search where edition_id = ?').run(editionId);
}

function deleteOrphanAuthors(db: DatabaseSync): void {
  db.exec('delete from authors where id not in (select author_id from book_authors)');
}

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
  return inTransaction(db, () => {
    deleteRows(db, editionId);
    db.prepare(
      `insert into books (edition_id, publisher_id, state, title, language, annotation, age_rating,
         ai_involvement, cycle_title, cycle_number, cover_sha, cover_ext, epub_sha, pdf_sha, word_count,
         published_at, updated_at, package_sha256)
       values (?, 'owner', 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict (edition_id) do update set
         title = excluded.title, language = excluded.language, annotation = excluded.annotation,
         age_rating = excluded.age_rating, ai_involvement = excluded.ai_involvement,
         cycle_title = excluded.cycle_title, cycle_number = excluded.cycle_number,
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
      m.cycle_title ?? null,
      m.cycle_number ?? null,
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
    deleteOrphanAuthors(db);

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
        bodies.push(section.paragraphs.map((para) => para.map((run) => run.text).join(' ')).join('\n'));
      }
    });

    db.prepare('insert into search (title, annotation, authors, body, edition_id) values (?, ?, ?, ?, ?)').run(
      m.title,
      m.annotation,
      m.authors.map((a) => a.display_name).join('\n'),
      bodies.join('\n'),
      editionId,
    );

    const row = db.prepare('select published_at from books where edition_id = ?').get(editionId);
    return { publishedAt: String(row?.published_at), updatedAt };
  });
}

/** Removes a book and all its rows (PUBLISH-002). Returns false for an unknown book. */
export function deleteBook(db: DatabaseSync, editionId: string): boolean {
  return inTransaction(db, () => {
    deleteRows(db, editionId);
    const r = db.prepare('delete from books where edition_id = ?').run(editionId);
    deleteOrphanAuthors(db);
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
