import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { AgeRating, AiInvolvement } from '../storage/manifest-types.js';

export const PAGE_SIZE = 24;
const MAX_TERMS = 8;
const MAX_TERM_LENGTH = 40;

/**
 * FTS5 MATCH expression for a reader's query, or null when it has no words. Only letters
 * and digits survive, each word is quoted as a prefix term ("word"*) and the terms are
 * joined by spaces (AND), so FTS syntax in the query (quotes, *, -, NEAR, brackets) is
 * never parsed and cannot raise an error.
 */
export function ftsQuery(q: string): string | null {
  const words = (q.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_TERMS);
  if (words.length === 0) return null;
  return words.map((w) => `"${[...w].slice(0, MAX_TERM_LENGTH).join('')}"*`).join(' ');
}

export interface BookCard {
  editionId: string;
  title: string;
  authors: { slug: string; name: string }[];
  ageRating: AgeRating;
  aiInvolvement: AiInvolvement;
  coverUrl: string;
}

export interface BookFilter {
  author?: string;
  genre?: string;
  age?: AgeRating;
  ai?: AiInvolvement;
  q?: string;
  page: number;
}

// Authors and genres sort the way a Ukrainian reader expects (І, Ї, Є, Ґ in their places),
// which SQLite's code-point order does not give.
const collator = new Intl.Collator('uk');

/** One page of books matching every given filter, and the total number of matches. */
export function listBooks(db: DatabaseSync, f: BookFilter): { items: BookCard[]; total: number } {
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  const match = f.q === undefined ? null : ftsQuery(f.q);
  if (match !== null) {
    where.push('b.edition_id in (select edition_id from search where search match ?)');
    params.push(match);
  }
  if (f.author !== undefined) {
    where.push(
      'b.edition_id in (select ba.edition_id from book_authors ba join authors a on a.id = ba.author_id where a.slug = ?)',
    );
    params.push(f.author);
  }
  if (f.genre !== undefined) {
    where.push('b.edition_id in (select edition_id from book_genres where code = ?)');
    params.push(f.genre);
  }
  if (f.age !== undefined) {
    where.push('b.age_rating = ?');
    params.push(f.age);
  }
  if (f.ai !== undefined) {
    where.push('b.ai_involvement = ?');
    params.push(f.ai);
  }
  const whereSql = where.length === 0 ? '' : `where ${where.join(' and ')}`;

  const total = Number(db.prepare(`select count(*) as n from books b ${whereSql}`).get(...params)?.n);
  const offset = (f.page - 1) * PAGE_SIZE;
  if (total === 0 || offset >= total) return { items: [], total };

  // With a query, rank by bm25 (lower is better); the join gives each book its search row.
  const sql =
    match === null
      ? `select b.edition_id, b.title, b.age_rating, b.ai_involvement, b.cover_sha, b.cover_ext
         from books b ${whereSql}
         order by b.published_at desc, b.edition_id
         limit ? offset ?`
      : `select b.edition_id, b.title, b.age_rating, b.ai_involvement, b.cover_sha, b.cover_ext
         from books b join search on search.edition_id = b.edition_id and search match ?
         ${whereSql}
         order by bm25(search), b.published_at desc, b.edition_id
         limit ? offset ?`;
  const rows = db.prepare(sql).all(...(match === null ? [] : [match]), ...params, PAGE_SIZE, offset);

  const ids = rows.map((r) => String(r.edition_id));
  const authors = authorsOf(db, ids);
  const items = rows.map((r) => ({
    editionId: String(r.edition_id),
    title: String(r.title),
    authors: authors.get(String(r.edition_id)) ?? [],
    ageRating: String(r.age_rating) as AgeRating,
    aiInvolvement: String(r.ai_involvement) as AiInvolvement,
    coverUrl: `/covers/${String(r.cover_sha)}.${String(r.cover_ext)}`,
  }));
  return { items, total };
}

// A separate query instead of group_concat(... order by ...), which needs SQLite 3.44.
function authorsOf(db: DatabaseSync, ids: string[]): Map<string, { slug: string; name: string }[]> {
  const out = new Map<string, { slug: string; name: string }[]>();
  const rows = db
    .prepare(
      `select ba.edition_id, a.slug, a.display_name
       from book_authors ba join authors a on a.id = ba.author_id
       where ba.edition_id in (${ids.map(() => '?').join(', ')})
       order by ba.edition_id, ba.position`,
    )
    .all(...ids);
  for (const r of rows) {
    const id = String(r.edition_id);
    const list = out.get(id) ?? [];
    list.push({ slug: String(r.slug), name: String(r.display_name) });
    out.set(id, list);
  }
  return out;
}

/** Authors with at least one book, by name. */
export function listAuthors(db: DatabaseSync): { slug: string; name: string; books: number }[] {
  return db
    .prepare(
      `select a.slug, a.display_name, count(distinct ba.edition_id) as books
       from authors a join book_authors ba on ba.author_id = a.id
       group by a.id`,
    )
    .all()
    .map((r) => ({ slug: String(r.slug), name: String(r.display_name), books: Number(r.books) }))
    .sort((x, y) => collator.compare(x.name, y.name) || collator.compare(x.slug, y.slug));
}

/** The author with this slug, or null when there is none or they have no books. */
export function getAuthor(db: DatabaseSync, slug: string): { slug: string; name: string } | null {
  const r = db
    .prepare(
      `select a.slug, a.display_name from authors a
       where a.slug = ? and exists (select 1 from book_authors ba where ba.author_id = a.id)`,
    )
    .get(slug);
  return r === undefined ? null : { slug: String(r.slug), name: String(r.display_name) };
}

/**
 * Genres with at least one book, by label. Codes are free strings from manifests; when books
 * give one code different labels, the smallest label wins, so the choice is stable.
 */
export function listGenres(db: DatabaseSync): { code: string; label: string; books: number }[] {
  return db
    .prepare('select code, min(label_uk) as label, count(*) as books from book_genres group by code')
    .all()
    .map((r) => ({ code: String(r.code), label: String(r.label), books: Number(r.books) }))
    .sort((x, y) => collator.compare(x.label, y.label) || collator.compare(x.code, y.code));
}

/** The genre with this code and its label, or null when no book has it. */
export function getGenre(db: DatabaseSync, code: string): { code: string; label: string } | null {
  const r = db.prepare('select min(label_uk) as label from book_genres where code = ?').get(code);
  return r === undefined || r.label === null ? null : { code, label: String(r.label) };
}
