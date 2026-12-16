import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { booksWord, Card } from './catalog.js';
import { Layout } from './layout.js';
import { renderNotFound, renderPage } from './pages.js';
import { getSeries, listSeries } from './queries.js';

export function registerSeries(app: Hono, db: DatabaseSync): void {
  app.get('/series', (c) => {
    const series = listSeries(db);
    return renderPage(
      c,
      <Layout title="Серії">
        <h1>Серії</h1>
        {series.length === 0 ? (
          <p class="empty">Поки що немає жодної серії.</p>
        ) : (
          <ul class="links">
            {series.map((s) => (
              <li>
                <a href={`/series/${s.slug}`}>{s.title}</a>{' '}
                <span class="meta">{`${s.authors.map((a) => a.name).join(', ')} · ${s.books} ${booksWord(s.books)}`}</span>
              </li>
            ))}
          </ul>
        )}
      </Layout>,
    );
  });

  // A series is short, so its page has every book and no pager.
  app.get('/series/:slug', (c) => {
    const series = getSeries(db, c.req.param('slug'));
    if (series === null) return renderNotFound(c);
    return renderPage(
      c,
      <Layout title={series.title}>
        <h1>{series.title}</h1>
        <ul class="cards">
          {series.books.map((b) => (
            <Card book={b} inSeries />
          ))}
        </ul>
      </Layout>,
    );
  });
}
