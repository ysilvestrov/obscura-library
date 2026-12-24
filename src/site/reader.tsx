import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import type { ManifestRun } from '../storage/manifest-types.js';
import { requireAge } from './age-gate.js';
import { editionIdGate } from './book.js';
import { Layout } from './layout.js';
import { renderNotFound, renderPage } from './pages.js';
import { type BookPage, getBook, getSection, type ReaderSection, sectionCount } from './queries.js';
import { carriedLabels, type CountVisit, hasLabels } from './visit.js';

// A section number as written in a link: a positive integer with no sign, leading zero,
// exponent or fraction.
const SECTION_NUMBER = /^[1-9][0-9]*$/;

// Bold outside, italic inside; the text is always a child, so it is escaped.
function Run({ run }: { run: ManifestRun }) {
  const inner = run.italic ? <em>{run.text}</em> : run.text;
  return <>{run.bold ? <strong>{inner}</strong> : inner}</>;
}

interface ReaderViewProps {
  book: BookPage;
  section: ReaderSection;
  n: number;
  count: number;
  labels: string;
}

function ReaderView({ book, section, n, count, labels }: ReaderViewProps) {
  const read = (k: number) => `/books/${book.editionId}/read/${k}${labels}`;
  return (
    <>
      <article class="reader">
        <p class="meta">
          <a href={`/books/${book.editionId}${labels}`}>{book.title}</a>
        </p>
        {section.partTitle === undefined ? null : <p class="part">{section.partTitle}</p>}
        <h1>{section.title}</h1>
        {section.paragraphs.map((p) => (
          <p>
            {p.map((run) => (
              <Run run={run} />
            ))}
          </p>
        ))}
      </article>
      <nav class="reader-nav" aria-label="Розділи книжки">
        {n > 1 ? <a href={read(n - 1)}>← Попередній</a> : null}
        <a href={`/books/${book.editionId}${labels}#toc`}>Зміст</a>
        {n < count ? <a href={read(n + 1)}>Наступний →</a> : null}
      </nav>
    </>
  );
}

export function registerReader(
  app: Hono,
  db: DatabaseSync,
  ageSecret: string,
  publicBaseUrl: string,
  countVisit: CountVisit,
): void {
  const base = publicBaseUrl.replace(/\/+$/, '');

  // An unknown book is 404; a 16+ or 18+ book goes through the age gate before anything else
  // is shown, then a section number outside 1..count is 404.
  app.get('/books/:id/read/:n', async (c) => {
    const id = c.req.param('id');
    const raw = c.req.param('n');
    // An id in another case is redirected only with a well-formed n, so a decoded n never
    // reaches Location; the lower-case path keeps its order (book, gate, n).
    if (id !== id.toLowerCase() && !SECTION_NUMBER.test(raw)) return renderNotFound(c);
    const canonical = editionIdGate(c, id, `/read/${raw}`);
    if (canonical !== null) return canonical;
    const book = getBook(db, id);
    if (book === null) return renderNotFound(c);
    if (book.ageRating !== '0+') {
      const gate = requireAge(c, book.ageRating, ageSecret);
      if (gate !== null) return gate;
    }
    const count = sectionCount(db, book.editionId);
    const n = SECTION_NUMBER.test(raw) ? Number(raw) : 0;
    if (n < 1 || n > count) return renderNotFound(c);
    const section = getSection(db, book.editionId, n);
    if (section === null) return renderNotFound(c);
    const page = await renderPage(
      c,
      <Layout
        title={`${section.title} — ${book.title}`}
        noindex={book.ageRating !== '0+'}
        canonical={hasLabels(c) ? `${base}/books/${book.editionId}/read/${n}` : undefined}
      >
        <ReaderView book={book} section={section} n={n} count={count} labels={carriedLabels(c)} />
      </Layout>,
    );
    countVisit(c, 'chapter', book.editionId, n);
    return page;
  });
}
