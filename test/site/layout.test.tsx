import { describe, expect, it } from 'vitest';
import { AGE_LABELS, AI_LABELS, aiStatement } from '../../src/site/labels.js';
import { Layout, setAssetVersions } from '../../src/site/layout.js';

const render = (node: unknown) => String(node);
const footerOf = (html: string) => html.slice(html.indexOf('<footer'), html.indexOf('</footer>') + '</footer>'.length);
const headerOf = (html: string) => html.slice(html.indexOf('<header'), html.indexOf('</header>') + '</header>'.length);
const WRITTEN_IN = '<a href="https://obscurawriter.com">Написано в Obscura</a>';

// Made-up versions: the real ones are the files' hashes, pinned in static.test.ts.
setAssetVersions({ 'site.css': 'aaaaaaaaaaaa', 'favicon.svg': 'bbbbbbbbbbbb' });

describe('Layout', () => {
  const page = render(
    <Layout title="<b>x</b>">
      <p>body</p>
    </Layout>,
  );

  it('escapes the title', () => {
    expect(page).toContain('<title>&lt;b&gt;x&lt;/b&gt; — Бібліотека Obscura</title>');
    expect(page).not.toContain('<b>x</b>');
  });

  it('declares Ukrainian and links the stylesheet and icon from /static with their versions', () => {
    expect(page).toContain('<html lang="uk">');
    expect(page).toContain('<link rel="stylesheet" href="/static/site.css?v=aaaaaaaaaaaa"/>');
    expect(page).toContain('<link rel="icon" href="/static/favicon.svg?v=bbbbbbbbbbbb" type="image/svg+xml"/>');
    expect(headerOf(page)).toContain('<img src="/static/favicon.svg?v=bbbbbbbbbbbb" alt="" width="32" height="32"/>');
  });

  it('has exactly one «Написано в Obscura» link in the footer', () => {
    expect(footerOf(page).split(WRITTEN_IN).length - 1).toBe(1);
  });

  it('has the brand, the navigation and «Написано в Obscura» in the header', () => {
    const header = headerOf(page);
    expect(header).toContain('<a class="brand" href="/">');
    expect(header).toContain('Бібліотека Obscura</a>');
    expect(header).toContain(
      '<nav aria-label="Розділи"><a href="/">Каталог</a><a href="/authors">Автори</a><a href="/series">Серії</a><a href="/about">Про сайт</a></nav>',
    );
    expect(header.split(WRITTEN_IN).length - 1).toBe(1);
  });

  it('renders the children inside main', () => {
    expect(page).toContain('<main><p>body</p></main>');
  });

  it('omits robots, description and Open Graph by default', () => {
    expect(page).not.toContain('name="robots"');
    expect(page).not.toContain('name="description"');
    expect(page).not.toContain('property="og:');
  });

  it('adds noindex when asked', () => {
    const html = render(<Layout title="t" noindex={true}>x</Layout>);
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('escapes description and Open Graph values inside attributes', () => {
    const html = render(
      <Layout
        title={'"><img src=x>'}
        description={'"><img src=x>'}
        og={{ url: 'https://obscurabooks.com/books/1', type: 'book', image: 'https://obscurabooks.com/covers/a.jpg' }}
      >
        x
      </Layout>,
    );
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('<meta name="description" content="&quot;&gt;&lt;img src=x&gt;"/>');
    expect(html).toContain('<meta property="og:title" content="&quot;&gt;&lt;img src=x&gt;"/>');
    expect(html).toContain('<meta property="og:description" content="&quot;&gt;&lt;img src=x&gt;"/>');
    expect(html).toContain('<meta property="og:type" content="book"/>');
    expect(html).toContain('<meta property="og:url" content="https://obscurabooks.com/books/1"/>');
    expect(html).toContain('<meta property="og:image" content="https://obscurabooks.com/covers/a.jpg"/>');
  });

  it('omits og:image when there is no image', () => {
    const html = render(<Layout title="t" og={{ url: 'https://obscurabooks.com/', type: 'website' }}>x</Layout>);
    expect(html).toContain('<meta property="og:type" content="website"/>');
    expect(html).not.toContain('og:image');
  });
});

describe('labels', () => {
  it('names the age ratings', () => {
    expect(AGE_LABELS).toEqual({ '0+': '0+', '16+': '16+', '18+': '18+' });
  });

  it('names AI involvement in Ukrainian', () => {
    expect(AI_LABELS).toEqual({
      manual: 'Власноруч',
      assisted: 'З допомогою ШІ',
      generated: 'Згенеровано ШІ',
      unknown: 'Невідомо',
    });
  });

  it('states AI involvement as the author’s claim', () => {
    expect(aiStatement('assisted')).toBe('Участь ШІ (за словами автора): З допомогою ШІ');
  });
});
