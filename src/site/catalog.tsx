import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import type { AgeRating, AiInvolvement } from '../storage/manifest-types.js';
import { AGE_LABELS, AI_LABELS } from './labels.js';
import { AiIcon, Layout } from './layout.js';
import { renderBadRequest, renderNotFound, renderPage } from './pages.js';
import {
  type BookCard,
  type BookFilter,
  getAuthor,
  getGenre,
  listAuthors,
  listBooks,
  listGenres,
  listSeries,
  PAGE_SIZE,
} from './queries.js';

const AGES: readonly AgeRating[] = ['0+', '16+', '18+'];
const AIS: readonly AiInvolvement[] = ['manual', 'assisted', 'ai_edited', 'generated', 'unknown'];

/** `page` absent → 1; a whole number ≥ 1 written without sign or leading zero; otherwise null. */
export function parsePage(raw: string | undefined): number | null {
  if (raw === undefined) return 1;
  return /^[1-9]\d*$/.test(raw) ? Number(raw) : null;
}

// An empty form field means "no filter"; an unknown age or AI value is ignored.
const text = (v: string | undefined) => (v === undefined || v === '' ? undefined : v);
const oneOf = <T extends string>(values: readonly T[], v: string | undefined): T | undefined =>
  values.find((x) => x === v);

/** Ukrainian plural of «книжка» after a number. */
export function booksWord(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'книжка';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'книжки';
  return 'книжок';
}

function href(base: string, params: Record<string, string | undefined>, page: number): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.set(k, v);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs === '' ? base : `${base}?${qs}`;
}

// The line under the authors: on a series page the book's number («Книга 2»), elsewhere
// its series («Серія: X, книга 2»).
function SeriesLine({ book, inSeries }: { book: BookCard; inSeries: boolean }) {
  const s = book.series;
  if (s === null) return null;
  if (inSeries) return s.number === null ? null : <p class="meta">{`Книга ${s.number}`}</p>;
  return (
    <p class="meta">
      Серія: <a href={`/series/${s.slug}`}>{s.title}</a>
      {s.number === null ? null : `, книга ${s.number}`}
    </p>
  );
}

// The cover repeats the title link for the mouse; it is hidden from screen readers and the
// tab order, so keyboard users meet one link per book.
export function Card({ book, inSeries = false }: { book: BookCard; inSeries?: boolean }) {
  const url = `/books/${book.editionId}`;
  return (
    <li class="card">
      <a href={url} tabindex={-1} aria-hidden="true">
        <img class="card-cover" src={book.coverUrl} alt="" loading="lazy" />
      </a>
      <h3 class="card-title"><a href={url}>{book.title}</a></h3>
      <p class="meta">
        {book.authors.map((a, i) => (
          <>{i > 0 ? ', ' : null}<a href={`/authors/${a.slug}`}>{a.name}</a></>
        ))}
      </p>
      <SeriesLine book={book} inSeries={inSeries} />
      <p class="meta card-marks"><span class="badge">{AGE_LABELS[book.ageRating]}</span> <AiIcon ai={book.aiInvolvement} /></p>
    </li>
  );
}

function Cards({ items }: { items: BookCard[] }) {
  if (items.length === 0) return <p class="empty">Нічого не знайдено.</p>;
  return (
    <ul class="cards">
      {items.map((b) => (
        <Card book={b} />
      ))}
    </ul>
  );
}

interface PagerProps {
  base: string;
  params: Record<string, string | undefined>;
  page: number;
  pages: number;
}

function Pager({ base, params, page, pages }: PagerProps) {
  if (pages <= 1) return null;
  return (
    <nav class="pager" aria-label="Сторінки">
      {page > 1 ? <a href={href(base, params, page - 1)} rel="prev">← Попередня</a> : null}
      <span class="meta">{`Сторінка ${page} з ${pages}`}</span>
      {page < pages ? <a href={href(base, params, page + 1)} rel="next">Наступна →</a> : null}
    </nav>
  );
}

interface Listing {
  base: string;
  params: Record<string, string | undefined>;
  filter: Omit<BookFilter, 'page'>;
  page: (cards: Child, page: number) => Child;
}

// Shared by the catalogue, author and genre pages: page validation, the 404 past the last
// page, cards and pager.
function renderListing(c: Context, db: DatabaseSync, l: Listing) {
  const page = parsePage(c.req.query('page'));
  if (page === null) return renderBadRequest(c);
  const { items, total } = listBooks(db, { ...l.filter, page });
  const pages = Math.ceil(total / PAGE_SIZE);
  if (total > 0 && page > pages) return renderNotFound(c);
  return renderPage(
    c,
    l.page(
      <>
        <Cards items={items} />
        <Pager base={l.base} params={l.params} page={page} pages={pages} />
      </>,
      page,
    ),
  );
}

interface FiltersProps {
  db: DatabaseSync;
  q: string | undefined;
  author: string | undefined;
  series: string | undefined;
  genre: string | undefined;
  age: AgeRating | undefined;
  ai: AiInvolvement | undefined;
}

function Filters({ db, q, author, series, genre, age, ai }: FiltersProps) {
  return (
    <form class="filters" method="get" action="/">
      <label>
        Пошук <input type="search" name="q" value={q ?? ''} />
      </label>
      <label>
        Автор{' '}
        <select name="author">
          <option value="">Усі</option>
          {listAuthors(db).map((a) => (
            <option value={a.slug} selected={a.slug === author}>{a.name}</option>
          ))}
        </select>
      </label>
      <label>
        Серія{' '}
        <select name="series">
          <option value="">Усі</option>
          {listSeries(db).map((s) => (
            <option value={s.slug} selected={s.slug === series}>{s.title}</option>
          ))}
        </select>
      </label>
      <label>
        Жанр{' '}
        <select name="genre">
          <option value="">Усі</option>
          {listGenres(db).map((g) => (
            <option value={g.code} selected={g.code === genre}>{g.label}</option>
          ))}
        </select>
      </label>
      <label>
        Вік{' '}
        <select name="age">
          <option value="">Будь-який</option>
          {AGES.map((a) => (
            <option value={a} selected={a === age}>{AGE_LABELS[a]}</option>
          ))}
        </select>
      </label>
      <label>
        Участь ШІ{' '}
        <select name="ai">
          <option value="">Будь-яка</option>
          {AIS.map((x) => (
            <option value={x} selected={x === ai}>{AI_LABELS[x]}</option>
          ))}
        </select>
      </label>
      <button class="button" type="submit">Показати</button>
    </form>
  );
}

function GenreLinks({ db }: { db: DatabaseSync }) {
  const genres = listGenres(db);
  if (genres.length === 0) return null;
  return (
    <section>
      <h2>Жанри</h2>
      <ul class="links">
        {genres.map((g) => (
          <li><a href={`/genres/${encodeURIComponent(g.code)}`}>{g.label}</a></li>
        ))}
      </ul>
    </section>
  );
}

export function registerCatalog(app: Hono, db: DatabaseSync): void {
  app.get('/', (c) => {
    const q = text(c.req.query('q'));
    const author = text(c.req.query('author'));
    const series = text(c.req.query('series'));
    const genre = text(c.req.query('genre'));
    const age = oneOf(AGES, c.req.query('age'));
    const ai = oneOf(AIS, c.req.query('ai'));
    return renderListing(c, db, {
      base: '/',
      params: { q, author, series, genre, age, ai },
      filter: { q, author, series, genre, age, ai },
      // Search results, filtered lists and later pages are not for search engines: only the
      // first page of the whole catalogue is indexed.
      page: (cards, page) => (
        <Layout
          title="Каталог"
          description="Книжки, написані в Obscura: читати онлайн або завантажити."
          noindex={page > 1 || [q, author, series, genre, age, ai].some((v) => v !== undefined)}
        >
          <h1>Каталог</h1>
          <Filters db={db} q={q} author={author} series={series} genre={genre} age={age} ai={ai} />
          {cards}
          <GenreLinks db={db} />
        </Layout>
      ),
    });
  });

  app.get('/authors', (c) => {
    const authors = listAuthors(db);
    return renderPage(
      c,
      <Layout title="Автори">
        <h1>Автори</h1>
        {authors.length === 0 ? (
          <p class="empty">Поки що немає жодного автора.</p>
        ) : (
          <ul class="links">
            {authors.map((a) => (
              <li><a href={`/authors/${a.slug}`}>{a.name}</a> <span class="meta">{`${a.books} ${booksWord(a.books)}`}</span></li>
            ))}
          </ul>
        )}
      </Layout>,
    );
  });

  app.get('/authors/:slug', (c) => {
    const author = getAuthor(db, c.req.param('slug'));
    if (author === null) return renderNotFound(c);
    return renderListing(c, db, {
      base: `/authors/${author.slug}`,
      params: {},
      filter: { author: author.slug },
      page: (cards) => (
        <Layout title={author.name}>
          <h1>{author.name}</h1>
          {cards}
        </Layout>
      ),
    });
  });

  app.get('/genres/:code', (c) => {
    const genre = getGenre(db, c.req.param('code'));
    if (genre === null) return renderNotFound(c);
    return renderListing(c, db, {
      base: `/genres/${encodeURIComponent(genre.code)}`,
      params: {},
      filter: { genre: genre.code },
      page: (cards) => (
        <Layout title={genre.label}>
          <h1>{genre.label}</h1>
          {cards}
        </Layout>
      ),
    });
  });
}
