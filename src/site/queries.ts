import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import type { AgeRating, AiInvolvement, ManifestParagraph } from '../storage/manifest-types.js';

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
  /**
   * The book's series (its title is the series' canonical one, from its earliest book, as on
   * /series) and the book's own number; null when the book is in no series.
   */
  series: { slug: string; title: string; number: number | null } | null;
}

export interface BookFilter {
  author?: string;
  series?: string;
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
  if (f.author !== undefined) {
    where.push(
      'b.edition_id in (select ba.edition_id from book_authors ba join authors a on a.id = ba.author_id where a.slug = ?)',
    );
    params.push(f.author);
  }
  if (f.series !== undefined) {
    where.push('b.cycle_slug = ?');
    params.push(f.series);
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

  // With a query, each FTS table is matched once: `text` holds the books whose title,
  // annotation, authors or body match, with their bm25 rank (lower is better); `hits` adds
  // the books whose series title matches. The join to books drops a search row left by a
  // book the previous release removed.
  const match = f.q === undefined ? null : ftsQuery(f.q);
  const withSql =
    match === null
      ? ''
      : `with text as materialized (select edition_id, bm25(search) as rank from search where search match ?),
         hits as (select edition_id from text union select edition_id from series_search where series_search match ?)`;
  const fromSql =
    match === null
      ? 'from books b'
      : 'from hits join books b on b.edition_id = hits.edition_id left join text on text.edition_id = b.edition_id';
  const matchParams = match === null ? [] : [match, match];

  const total = Number(db.prepare(`${withSql} select count(*) as n ${fromSql} ${whereSql}`).get(...matchParams, ...params)?.n);
  const offset = (f.page - 1) * PAGE_SIZE;
  if (total === 0 || offset >= total) return { items: [], total };

  // Text hits by rank first, then books found only by their series title, newest first.
  const order =
    match === null
      ? 'b.published_at desc, b.edition_id'
      : 'text.rank is null, text.rank, b.published_at desc, b.edition_id';
  const rows = db
    .prepare(`${withSql} select ${CARD_COLUMNS} ${fromSql} ${whereSql} order by ${order} limit ? offset ?`)
    .all(...matchParams, ...params, PAGE_SIZE, offset);
  return { items: toCards(db, rows), total };
}

const CARD_COLUMNS =
  'b.edition_id, b.title, b.age_rating, b.ai_involvement, b.cover_sha, b.cover_ext, b.cycle_slug, b.cycle_title, b.cycle_number';

type Row = Record<string, SQLOutputValue>;

// The publish path stores the series title trimmed; a row the previous release wrote may not be.
const seriesTitle = (v: SQLOutputValue | undefined) => String(v).trim();

// The canonical title of each series: the trimmed cycle_title of its earliest published book,
// the same title /series shows.
function seriesTitles(db: DatabaseSync, slugs: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (slugs.length === 0) return out;
  const rows = db
    .prepare(
      `select cycle_slug, cycle_title from books where cycle_slug in (${slugs.map(() => '?').join(', ')})
       order by published_at, edition_id`,
    )
    .all(...slugs);
  for (const r of rows) {
    const slug = String(r.cycle_slug);
    if (!out.has(slug)) out.set(slug, seriesTitle(r.cycle_title));
  }
  return out;
}

function toCards(db: DatabaseSync, rows: Row[]): BookCard[] {
  const authors = authorsOf(db, rows.map((r) => String(r.edition_id)));
  const titles = seriesTitles(db, [...new Set(rows.flatMap((r) => (r.cycle_slug === null ? [] : [String(r.cycle_slug)])))]);
  return rows.map((r) => ({
    editionId: String(r.edition_id),
    title: String(r.title),
    authors: authors.get(String(r.edition_id)) ?? [],
    ageRating: String(r.age_rating) as AgeRating,
    aiInvolvement: String(r.ai_involvement) as AiInvolvement,
    coverUrl: `/covers/${String(r.cover_sha)}.${String(r.cover_ext)}`,
    series:
      r.cycle_slug === null
        ? null
        : {
            slug: String(r.cycle_slug),
            title: titles.get(String(r.cycle_slug)) ?? seriesTitle(r.cycle_title),
            number: r.cycle_number === null ? null : Number(r.cycle_number),
          },
  }));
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

// A genre's label: the smallest non-blank trimmed label_uk its books give it, else its code.
// trim() alone strips only spaces; tabs, line feeds, vertical tabs, form feeds and carriage
// returns go too, so a label of whitespace alone counts as blank.
const GENRE_LABEL = "min(nullif(trim(label_uk, ' ' || char(9, 10, 11, 12, 13)), ''))";
const labelOr = (label: SQLOutputValue | undefined, code: string) => (label === null || label === undefined ? code : String(label));

/**
 * Genres with at least one book, by label. Codes are free strings from manifests; when books
 * give one code different labels, the smallest non-blank one wins, so the choice is stable;
 * a code with only blank labels is shown as the code.
 */
export function listGenres(db: DatabaseSync): { code: string; label: string; books: number }[] {
  return db
    .prepare(`select code, ${GENRE_LABEL} as label, count(*) as books from book_genres group by code`)
    .all()
    .map((r) => ({ code: String(r.code), label: labelOr(r.label, String(r.code)), books: Number(r.books) }))
    .sort((x, y) => collator.compare(x.label, y.label) || collator.compare(x.code, y.code));
}

/** The genre with this code and its label (as in listGenres), or null when no book has it. */
export function getGenre(db: DatabaseSync, code: string): { code: string; label: string } | null {
  const r = db.prepare(`select ${GENRE_LABEL} as label, count(*) as books from book_genres where code = ?`).get(code);
  return r === undefined || Number(r.books) === 0 ? null : { code, label: labelOr(r.label, code) };
}

export interface SeriesSummary {
  slug: string;
  title: string;
  authors: { slug: string; name: string }[];
  books: number;
}

/**
 * Series with at least one book, by title. A series' title is the cycle_title of its
 * earliest published book; its authors are those of its books, each at its first
 * appearance (books by publication, authors in manifest order).
 */
export function listSeries(db: DatabaseSync): SeriesSummary[] {
  const series = new Map<string, SeriesSummary>();
  for (const r of db
    .prepare(
      `select cycle_slug, cycle_title from books where cycle_slug is not null
       order by published_at, edition_id`,
    )
    .all()) {
    const slug = String(r.cycle_slug);
    const found = series.get(slug);
    if (found === undefined) series.set(slug, { slug, title: seriesTitle(r.cycle_title), authors: [], books: 1 });
    else found.books += 1;
  }
  const authorRows = db
    .prepare(
      `select b.cycle_slug, a.slug, a.display_name
       from books b join book_authors ba on ba.edition_id = b.edition_id join authors a on a.id = ba.author_id
       where b.cycle_slug is not null
       order by b.published_at, b.edition_id, ba.position`,
    )
    .all();
  for (const r of authorRows) {
    const s = series.get(String(r.cycle_slug));
    if (s !== undefined && !s.authors.some((a) => a.slug === String(r.slug))) {
      s.authors.push({ slug: String(r.slug), name: String(r.display_name) });
    }
  }
  return [...series.values()].sort((x, y) => collator.compare(x.title, y.title) || collator.compare(x.slug, y.slug));
}

/**
 * The series with this slug and its books by cycle_number (books without one last), then
 * by publication; null when no book is in it.
 */
export function getSeries(
  db: DatabaseSync,
  slug: string,
): { slug: string; title: string; books: (BookCard & { number: number | null })[] } | null {
  const rows = db
    .prepare(
      `select ${CARD_COLUMNS} from books b where b.cycle_slug = ?
       order by b.cycle_number is null, b.cycle_number, b.published_at, b.edition_id`,
    )
    .all(slug);
  if (rows.length === 0) return null;
  const first = db
    .prepare('select cycle_title from books where cycle_slug = ? order by published_at, edition_id limit 1')
    .get(slug);
  return {
    slug,
    title: seriesTitle(first?.cycle_title),
    books: toCards(db, rows).map((card) => ({ ...card, number: card.series?.number ?? null })),
  };
}

export interface TocEntry {
  position: number;
  title: string;
  /** The part's title, only on the first section of a part that has one. */
  partTitle?: string;
}

export interface BookPage extends BookCard {
  annotation: string;
  language: string;
  wordCount: number;
  /** In manifest order. */
  genres: { code: string; label: string }[];
  publishedAt: string;
  updatedAt: string;
  epub: { sha: string };
  pdf: { sha: string };
  cover: { sha: string; ext: 'jpg' | 'png' };
  toc: TocEntry[];
}

/** Everything the book page shows, or null for an unknown book. The series is the card's. */
export function getBook(db: DatabaseSync, id: string): BookPage | null {
  const r = db
    .prepare(
      `select ${CARD_COLUMNS}, b.annotation, b.language, b.word_count, b.published_at, b.updated_at,
         b.epub_sha, b.pdf_sha
       from books b where b.edition_id = ?`,
    )
    .get(id);
  if (r === undefined) return null;
  const card = toCards(db, [r])[0] as BookCard;
  // book_genres has no position column; its rowid follows the manifest's insertion order.
  // Each genre is named by its label across all books (as in listGenres), not by this book's.
  const genres = db
    .prepare(
      `select g.code, (select ${GENRE_LABEL} from book_genres where code = g.code) as label
       from book_genres g where g.edition_id = ? order by g.rowid`,
    )
    .all(id)
    .map((g) => ({ code: String(g.code), label: labelOr(g.label, String(g.code)) }));
  const toc: TocEntry[] = [];
  let part: number | null = null;
  for (const s of db
    .prepare('select part_position, part_title, position, title from sections where edition_id = ? order by position')
    .all(id)) {
    const entry: TocEntry = { position: Number(s.position), title: String(s.title) };
    const partTitle = s.part_title === null ? '' : String(s.part_title).trim();
    if (Number(s.part_position) !== part && partTitle !== '') entry.partTitle = partTitle;
    part = Number(s.part_position);
    toc.push(entry);
  }
  return {
    ...card,
    annotation: String(r.annotation),
    language: String(r.language),
    wordCount: Number(r.word_count),
    genres,
    publishedAt: String(r.published_at),
    updatedAt: String(r.updated_at),
    epub: { sha: String(r.epub_sha) },
    pdf: { sha: String(r.pdf_sha) },
    cover: { sha: String(r.cover_sha), ext: String(r.cover_ext) as 'jpg' | 'png' },
    toc,
  };
}

// A fixed map from kind to column, never a column name built from the request.
const FILE_COLUMN = { epub: 'epub_sha', pdf: 'pdf_sha' } as const;

/**
 * The 0+ book that has this file as its EPUB or PDF, the earliest published of several, or
 * null. 16+ and 18+ books never count: their files are served only through the age gate.
 */
export function fileOwner(db: DatabaseSync, sha: string, kind: 'epub' | 'pdf'): { title: string } | null {
  const r = db
    .prepare(
      `select title from books where ${FILE_COLUMN[kind]} = ? and age_rating = '0+'
       order by published_at, edition_id limit 1`,
    )
    .get(sha);
  return r === undefined ? null : { title: String(r.title) };
}

/** Whether some book has this cover (sha and extension). */
export function hasCover(db: DatabaseSync, sha: string, ext: 'jpg' | 'png'): boolean {
  return db.prepare('select 1 from books where cover_sha = ? and cover_ext = ? limit 1').get(sha, ext) !== undefined;
}

/** How many sections a book has; 0 for an unknown book. */
export function sectionCount(db: DatabaseSync, id: string): number {
  const r = db.prepare('select count(*) as n from sections where edition_id = ?').get(id);
  return Number(r?.n ?? 0);
}

export interface ReaderSection {
  title: string;
  /** Only on the first section of a part whose title is not blank, as in the contents. */
  partTitle?: string;
  paragraphs: ManifestParagraph[];
}

/** Section `n` (1-based position) of a book with its paragraphs, or null. */
export function getSection(db: DatabaseSync, id: string, n: number): ReaderSection | null {
  const r = db
    .prepare('select part_position, part_title, title, body_json from sections where edition_id = ? and position = ?')
    .get(id, n);
  if (r === undefined) return null;
  const section: ReaderSection = {
    title: String(r.title),
    paragraphs: JSON.parse(String(r.body_json)) as ManifestParagraph[],
  };
  const partTitle = r.part_title === null ? '' : String(r.part_title).trim();
  const previous = db
    .prepare('select part_position from sections where edition_id = ? and position = ?')
    .get(id, n - 1);
  const firstOfPart = previous === undefined || Number(previous.part_position) !== Number(r.part_position);
  if (firstOfPart && partTitle !== '') section.partTitle = partTitle;
  return section;
}
