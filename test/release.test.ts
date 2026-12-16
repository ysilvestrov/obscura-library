import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readReleaseSha, resolveReleaseSha } from '../src/release.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-lib-'));
  file = path.join(dir, 'release.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('readReleaseSha', () => {
  it('reads the sha', () => {
    fs.writeFileSync(file, JSON.stringify({ sha: 'f'.repeat(40) }));
    expect(readReleaseSha(file)).toBe('f'.repeat(40));
  });

  it('returns undefined for a missing file', () => {
    expect(readReleaseSha(file)).toBeUndefined();
  });

  it('returns undefined for a corrupt file instead of throwing', () => {
    fs.writeFileSync(file, '{"sha": "abc');
    expect(readReleaseSha(file)).toBeUndefined();
  });

  it('returns undefined when sha is not a string', () => {
    fs.writeFileSync(file, JSON.stringify({ sha: 42 }));
    expect(readReleaseSha(file)).toBeUndefined();
  });
});

describe('resolveReleaseSha', () => {
  it('prefers release.json over RELEASE_SHA', () => {
    fs.writeFileSync(file, JSON.stringify({ sha: 'f'.repeat(40) }));
    expect(resolveReleaseSha(file, { RELEASE_SHA: 'a'.repeat(40) })).toBe('f'.repeat(40));
  });

  it('falls back to RELEASE_SHA when release.json is absent', () => {
    expect(resolveReleaseSha(file, { RELEASE_SHA: 'a'.repeat(40) })).toBe('a'.repeat(40));
  });

  it('ignores RELEASE_SHA when release.json exists but is corrupt', () => {
    fs.writeFileSync(file, '{"sha": "abc');
    expect(resolveReleaseSha(file, { RELEASE_SHA: 'a'.repeat(40) })).toBeUndefined();
  });

  it('is undefined without release.json and RELEASE_SHA', () => {
    expect(resolveReleaseSha(file, {})).toBeUndefined();
  });
});
