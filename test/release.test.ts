import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readReleaseSha } from '../src/release.js';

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
