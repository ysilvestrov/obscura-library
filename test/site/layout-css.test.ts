import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_PUBLIC } from './app.js';

const css = fs.readFileSync(path.join(REPO_PUBLIC, 'site.css'), 'utf8');

// One rule block by its exact selector: the text between `<selector> {` and the next `}`.
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {\n`);
  expect(start).not.toBe(-1);
  const body = css.slice(start + selector.length + 4);
  return body.slice(0, body.indexOf('}'));
}

describe('layout of cards and the book page', () => {
  it('a card is a column, so its marks line can sit on the bottom edge', () => {
    expect(rule('.card')).toContain('display: flex;\n  flex-direction: column;');
    expect(rule('.card .card-marks')).toBe('  margin-top: auto;\n  padding-top: var(--space-actions);\n');
  });

  it('every catalogue cover fills a 2:3 frame and is cropped, not letterboxed', () => {
    expect(rule('.card .card-cover')).toBe('  aspect-ratio: 2 / 3;\n  object-fit: cover;\n');
  });

  it('the book page text column is capped at 42rem and not centred', () => {
    expect(rule('.book-text')).toBe('  max-width: 42rem;\n');
  });
});
