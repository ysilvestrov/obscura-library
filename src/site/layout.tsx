import type { Child } from 'hono/jsx';

export const SITE_NAME = 'Бібліотека Obscura';
export const OBSCURA_URL = 'https://obscurawriter.com';

export interface OpenGraph {
  image?: string;
  url: string;
  type: 'website' | 'book';
}

export interface LayoutProps {
  title: string;
  description?: string;
  og?: OpenGraph;
  noindex?: boolean;
  children?: Child;
}

const WrittenIn = () => <a href={OBSCURA_URL}>Написано в Obscura</a>;

// Every value is passed as a JSX child or attribute, so hono/jsx escapes it: text from a
// manifest never becomes markup.
export function Layout({ title, description, og, noindex, children }: LayoutProps) {
  return (
    <html lang="uk">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} — ${SITE_NAME}`}</title>
        {description === undefined ? null : <meta name="description" content={description} />}
        {noindex ? <meta name="robots" content="noindex" /> : null}
        {og === undefined ? null : (
          <>
            <meta property="og:title" content={title} />
            <meta property="og:type" content={og.type} />
            <meta property="og:url" content={og.url} />
            {og.image === undefined ? null : <meta property="og:image" content={og.image} />}
            {description === undefined ? null : <meta property="og:description" content={description} />}
          </>
        )}
        <link rel="stylesheet" href="/static/site.css" />
        <link rel="icon" href="/static/favicon.svg" type="image/svg+xml" />
      </head>
      <body>
        <header class="site-header">
          <a class="brand" href="/">
            <img src="/static/favicon.svg" alt="" width="32" height="32" />
            {SITE_NAME}
          </a>
          <nav aria-label="Розділи">
            <a href="/">Каталог</a>
            <a href="/authors">Автори</a>
            <a href="/series">Серії</a>
            <a href="/about">Про сайт</a>
          </nav>
          <p class="written-in">
            <WrittenIn />
          </p>
        </header>
        <main>{children}</main>
        <footer class="site-footer">
          <p>
            <WrittenIn />
          </p>
        </footer>
      </body>
    </html>
  );
}
