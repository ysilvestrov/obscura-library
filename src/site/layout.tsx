import type { Child } from 'hono/jsx';
import type { AiInvolvement } from '../storage/manifest-types.js';
import { aiStatement } from './labels.js';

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
  /** The page's own address, given when it was opened with the labels of a post. */
  canonical?: string | undefined;
  children?: Child;
}

const WrittenIn = () => <a href={OBSCURA_URL}>Написано в Obscura</a>;

/** The only files under /static/. */
export const STATIC_NAMES = [
  'site.css',
  'favicon.svg',
  'favicon-32.png',
  'apple-touch-icon.png',
  'ai-manual.png',
  'ai-assisted.png',
  'ai-ai-edited.png',
  'ai-generated.png',
  'ai-unknown.png',
] as const;
export type StaticName = (typeof STATIC_NAMES)[number];

/** The files under /static/ and, for each, its version: the first 12 hex of its sha256. */
export type AssetVersions = Readonly<Record<StaticName, string>>;

let versions: AssetVersions | null = null;

/** Set once by registerSite from the bytes it serves; tests may set made-up values. */
export function setAssetVersions(v: AssetVersions): void {
  versions = v;
}

// A static file's address with its version, so a changed file gets a new URL and the old one
// can be cached for a year. Rendering a page before the versions are known is a bug.
function asset(name: keyof AssetVersions): string {
  if (versions === null) throw new Error('static asset versions are not set');
  return `/static/${name}?v=${versions[name]}`;
}

const AI_ICONS: Readonly<Record<AiInvolvement, StaticName>> = {
  manual: 'ai-manual.png',
  assisted: 'ai-assisted.png',
  ai_edited: 'ai-ai-edited.png',
  generated: 'ai-generated.png',
  unknown: 'ai-unknown.png',
};

/** The author's AI statement as an icon; the full text is its hover hint and its alt text. */
export function AiIcon({ ai }: { ai: AiInvolvement }) {
  const text = aiStatement(ai);
  return <img class="ai-icon" src={asset(AI_ICONS[ai])} width="32" height="32" alt={text} title={text} />;
}

// Every value is passed as a JSX child or attribute, so hono/jsx escapes it: text from a
// manifest never becomes markup.
export function Layout({ title, description, og, noindex, canonical, children }: LayoutProps) {
  return (
    <html lang="uk">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} — ${SITE_NAME}`}</title>
        {description === undefined ? null : <meta name="description" content={description} />}
        {noindex ? <meta name="robots" content="noindex" /> : null}
        {canonical === undefined ? null : <link rel="canonical" href={canonical} />}
        {og === undefined ? null : (
          <>
            <meta property="og:title" content={title} />
            <meta property="og:type" content={og.type} />
            <meta property="og:url" content={og.url} />
            {og.image === undefined ? null : <meta property="og:image" content={og.image} />}
            {description === undefined ? null : <meta property="og:description" content={description} />}
          </>
        )}
        <link rel="stylesheet" href={asset('site.css')} />
        <link rel="icon" href={asset('favicon.svg')} type="image/svg+xml" />
        <link rel="icon" href={asset('favicon-32.png')} type="image/png" sizes="32x32" />
        <link rel="apple-touch-icon" href={asset('apple-touch-icon.png')} />
      </head>
      <body>
        <header class="site-header">
          <a class="brand" href="/">
            <img src={asset('favicon.svg')} alt="" width="32" height="32" />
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
