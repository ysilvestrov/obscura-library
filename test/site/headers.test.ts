import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSP } from '../../src/site/headers.js';
import { ENV, siteApp } from './app.js';
import { EPUB, publish, sha } from './fixtures.js';

const EXACT_CSP =
  "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PRIVACY_HTML =
  '<p>Сайт використовує один cookie — лише щоб запам&#39;ятати підтвердження віку. Ми рахуємо, скільки разів за день відкрили книжку чи главу й натиснули завантаження, і звідки прийшли: за міткою в посиланні або назвою сайту. Зберігаємо лише загальні числа, без IP-адрес, даних про пристрій і історії окремих читачів.</p>';

const { app, lines, close } = siteApp();
app.get('/boom', () => {
  throw new Error('site exploded');
});
app.get('/api/boom', () => {
  throw new Error('api exploded');
});
const withContact = siteApp({ ...ENV, CONTACT_EMAIL: 'library@obscurawriter.com' });
const gated = siteApp();
// An 18+ book with a fixed id, so the rows below are static.
const ADULT = '00000000-0000-4000-8000-00000000a018';
beforeAll(async () => {
  await publish(gated, { age_rating: '18+' }, {}, ADULT);
});
afterAll(() => {
  close();
  withContact.close();
  gated.close();
});

describe('security headers', () => {
  it('pins the CSP string', () => {
    expect(CSP).toBe(EXACT_CSP);
  });

  it('GET /about is HTML with CSP, nosniff, referrer policy and private no-cache', async () => {
    const res = await app.request('/about');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=UTF-8');
    expect(res.headers.get('content-security-policy')).toBe(EXACT_CSP);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
  });

  const GET: RequestInit = { method: 'GET' };
  const AGE_FORM: RequestInit = {
    method: 'POST',
    body: 'level=18&next=%2F',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  };
  it.each([
    ['301 to a lower-case id', '/books/0B7E2A52-6F0E-4A8E-9D0C-1F2A3B4C5D6E', GET, 301],
    ['302 to /age', `/books/${ADULT}/read/1`, GET, 302],
    ['303 after the age form', '/age', AGE_FORM, 303],
    ['robots.txt', '/robots.txt', GET, 200],
    ['sitemap.xml', '/sitemap.xml', GET, 200],
    ['404 for a gated book file', `/files/${sha(EPUB)}.epub`, GET, 404],
  ])('%s carries CSP and nosniff', async (_name, url, init, status) => {
    const res = await gated.app.request(url, init);
    await res.arrayBuffer();
    expect(res.status).toBe(status);
    expect(res.headers.get('content-security-policy')).toBe(EXACT_CSP);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('GET /health keeps its JSON and gets no site headers', async () => {
    const res = await app.request('/health');
    expect(await res.json()).toEqual({ status: 'ok', sha: null });
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('cache-control')).toBeNull();
  });
});

describe('/about', () => {
  it('starts with a doctype and states the privacy note verbatim', async () => {
    const body = await (await app.request('/about')).text();
    expect(body.startsWith('<!DOCTYPE html><html lang="uk">')).toBe(true);
    expect(body).toContain(PRIVACY_HTML);
  });

  it('has no contact line without CONTACT_EMAIL', async () => {
    const body = await (await app.request('/about')).text();
    expect(body).not.toContain('mailto:');
  });

  it('links the contact address from CONTACT_EMAIL', async () => {
    const body = await (await withContact.app.request('/about')).text();
    expect(body).toContain('<a href="mailto:library@obscurawriter.com">library@obscurawriter.com</a>');
  });
});

describe('site errors', () => {
  it('GET /nope is the HTML 404 page in the layout', async () => {
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/html; charset=UTF-8');
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    expect(res.headers.get('content-security-policy')).toBe(EXACT_CSP);
    const body = await res.text();
    expect(body).toContain('<title>Сторінку не знайдено — Бібліотека Obscura</title>');
    expect(body).toContain('<h1>Сторінку не знайдено</h1>');
    expect(body).toContain('<meta name="robots" content="noindex"/>');
  });

  it('an unknown /api path keeps the plain 404 of the core', async () => {
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
    expect(await res.text()).toBe('404 Not Found');
    expect(res.headers.get('content-security-policy')).toBeNull();
  });

  it('an error on a site page is the HTML 500 page and is logged', async () => {
    lines.length = 0;
    const res = await app.request('/boom');
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toBe('text/html; charset=UTF-8');
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    expect(res.headers.get('content-security-policy')).toBe(EXACT_CSP);
    const body = await res.text();
    expect(body).toContain('<h1>Щось пішло не так</h1>');
    expect(body).not.toContain('site exploded');
    expect(lines.map((l) => [l.event, l.error])).toEqual([['request_failed', 'site exploded']]);
  });

  it('an error on an /api path stays the JSON 500 and is logged', async () => {
    lines.length = 0;
    const res = await app.request('/api/boom');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal' });
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(lines.map((l) => [l.event, l.error])).toEqual([['request_failed', 'api exploded']]);
  });
});
