import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono } from 'hono';
import { AGE_LABELS } from './labels.js';
import { AiIcon, Layout } from './layout.js';
import { renderNotFound, renderPage } from './pages.js';
import { type BookPage, getBook } from './queries.js';
import { carriedLabels, type CountVisit, hasLabels } from './visit.js';

// The shape of an edition_id in any letter case; anything else is 404 without a redirect, so
// a decoded path parameter never reaches the Location header.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The check every /books/{edition_id}… route makes before touching the database: null when
 * the id is a lower-case UUID; the HTML 404 when it is not a UUID; a 301 to
 * `/books/<lower-case id><rest>` when it is one in another case, with the labels of a post and
 * nothing else of the query. `rest` must already be validated by the caller (it goes into
 * Location as given).
 */
export function editionIdGate(c: Context, id: string, rest: string): Response | Promise<Response> | null {
  if (!UUID.test(id)) return renderNotFound(c);
  const lower = id.toLowerCase();
  return lower === id ? null : c.redirect(`/books/${lower}${rest}${carriedLabels(c)}`, 301);
}

const DESCRIPTION_LIMIT = 200;

/**
 * The annotation as one line for `description` and `og:description`: whitespace runs become
 * one space; a longer text is cut at the last word boundary so that, with «…», it is at most
 * 200 characters (code points). One word longer than that is cut inside the word.
 */
export function excerpt(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  if (chars.length <= DESCRIPTION_LIMIT) return chars.join('');
  const head = chars.slice(0, DESCRIPTION_LIMIT - 1).join('');
  const space = head.lastIndexOf(' ');
  const cut = chars[DESCRIPTION_LIMIT - 1] === ' ' || space === -1 ? head : head.slice(0, space);
  return `${cut.trimEnd()}…`;
}

// Every rating goes through the server: Cloudflare answers a cached /files/ PDF by itself, and
// such a download would not be counted (STATS-001).
function Download({ book, fmt, labels }: { book: BookPage; fmt: 'epub' | 'pdf'; labels: string }) {
  return <a href={`/books/${book.editionId}/download/${fmt}${labels}`}>{fmt.toUpperCase()}</a>;
}

function BookView({ book, labels }: { book: BookPage; labels: string }) {
  const read = (n: number) => `/books/${book.editionId}/read/${n}${labels}`;
  const paragraphs = book.annotation
    .split('\n')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  const s = book.series;
  return (
    <>
      <article class="book">
        <img class="book-cover" src={book.coverUrl} alt={book.title} />
        <div class="book-info">
          <h1>{book.title}</h1>
          <p class="meta">
            {book.authors.map((a, i) => (
              <>{i > 0 ? ', ' : null}<a href={`/authors/${a.slug}`}>{a.name}</a></>
            ))}
          </p>
          {s === null ? null : (
            <p class="meta">
              Серія: <a href={`/series/${s.slug}`}>{s.title}</a>
              {s.number === null ? null : `, книга ${s.number}`}
            </p>
          )}
          <p class="meta">
            {book.genres.map((g, i) => (
              <>{i > 0 ? ', ' : null}<a href={`/genres/${encodeURIComponent(g.code)}`}>{g.label}</a></>
            ))}
          </p>
          <p class="meta"><span class="badge">{AGE_LABELS[book.ageRating]}</span> <AiIcon ai={book.aiInvolvement} /></p>
          <p class="meta">{`Слів: ${book.wordCount}`}</p>
          <p class="actions">
            <a class="button" href={read(1)}>Читати</a> <Download book={book} fmt="epub" labels={labels} />{' '}
            <Download book={book} fmt="pdf" labels={labels} />
          </p>
          {/* The annotation and the contents share the info column's left edge (no centred
              block under the cover); .book-text caps the line at 42rem. */}
          <section class="book-text">
            <h2>Анотація</h2>
            {paragraphs.map((p) => (
              <p>{p}</p>
            ))}
          </section>
          <section class="book-text" id="toc">
            <h2>Зміст</h2>
            <ul class="toc">
              {book.toc.map((e) => (
                <>
                  {e.partTitle === undefined ? null : <li class="toc-part">{e.partTitle}</li>}
                  <li><a href={read(e.position)}>{e.title}</a></li>
                </>
              ))}
            </ul>
          </section>
        </div>
      </article>
    </>
  );
}

export function registerBook(app: Hono, db: DatabaseSync, publicBaseUrl: string, count: CountVisit): void {
  const base = publicBaseUrl.replace(/\/+$/, '');

  // Open to everyone for every rating: the cover, the annotation and the rating label show;
  // reading and downloading a 16+ or 18+ book go through the age gate.
  app.get('/books/:id', async (c) => {
    const id = c.req.param('id');
    const canonical = editionIdGate(c, id, '');
    if (canonical !== null) return canonical;
    const book = getBook(db, id);
    if (book === null) return renderNotFound(c);
    // A blank annotation gives no description at all rather than an empty one.
    const description = excerpt(book.annotation);
    const url = `${base}/books/${book.editionId}`;
    const page = await renderPage(
      c,
      <Layout
        title={book.title}
        canonical={hasLabels(c) ? url : undefined}
        description={description === '' ? undefined : description}
        og={{ type: 'book', url, image: `${base}${book.coverUrl}` }}
      >
        <BookView book={book} labels={carriedLabels(c)} />
      </Layout>,
    );
    count(c, 'book', book.editionId);
    return page;
  });
}
