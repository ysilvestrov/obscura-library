import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStore } from '../../src/storage/files.js';

// Points the final name into a directory that does not exist, so rename fails.
class UnrenamableStore extends FileStore {
  override path(): string {
    return path.join(this.dir, 'missing', 'target.pdf');
  }
}

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-lib-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('FileStore', () => {
  it('creates its directory', () => {
    const files = path.join(dir, 'files');
    new FileStore(files);
    expect(fs.statSync(files).isDirectory()).toBe(true);
  });

  it('writes the bytes under <sha>.<ext>', async () => {
    const store = new FileStore(dir);
    await store.put(new Uint8Array([37, 80, 68, 70]), C, 'pdf');
    expect(store.path(C, 'pdf')).toBe(path.join(dir, `${C}.pdf`));
    expect([...fs.readFileSync(path.join(dir, `${C}.pdf`))]).toEqual([37, 80, 68, 70]);
    expect(store.has(C, 'pdf')).toBe(true);
    expect(store.has(C, 'epub')).toBe(false);
  });

  it('keeps one file and no .tmp when the same bytes are put twice', async () => {
    const store = new FileStore(dir);
    await store.put(new Uint8Array([1, 2, 3]), C, 'pdf');
    await store.put(new Uint8Array([1, 2, 3]), C, 'pdf');
    expect(fs.readdirSync(dir)).toEqual([`${C}.pdf`]);
  });

  it('does not overwrite an existing file', async () => {
    const store = new FileStore(dir);
    await store.put(new Uint8Array([1]), C, 'png');
    await store.put(new Uint8Array([2]), C, 'png');
    expect([...fs.readFileSync(path.join(dir, `${C}.png`))]).toEqual([1]);
  });

  it('removes the .tmp file when the rename fails', async () => {
    const store = new UnrenamableStore(dir);
    await expect(store.put(new Uint8Array([1, 2, 3]), C, 'pdf')).rejects.toThrow('ENOENT');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('rejects a name that is not a sha256', async () => {
    const store = new FileStore(dir);
    await expect(store.put(new Uint8Array([1]), '../x', 'pdf')).rejects.toThrow('invalid sha256');
    expect(() => store.path('A'.repeat(64), 'pdf')).toThrow('invalid sha256');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('gc removes unreferenced files and orphaned .tmp and returns them sorted', async () => {
    const store = new FileStore(dir);
    fs.writeFileSync(path.join(dir, `${A}.pdf`), 'a');
    fs.writeFileSync(path.join(dir, `${B}.pdf`), 'b');
    fs.writeFileSync(path.join(dir, '.x.tmp'), 'x');
    fs.writeFileSync(path.join(dir, 'y.tmp'), 'y');
    fs.writeFileSync(path.join(dir, 'README'), 'not ours');
    expect(await store.gc(new Set([`${A}.pdf`]))).toEqual(['.x.tmp', `${B}.pdf`, 'y.tmp']);
    expect(fs.readdirSync(dir).sort()).toEqual(['README', `${A}.pdf`]);
  });

  it('gc on an empty directory removes nothing', async () => {
    const store = new FileStore(dir);
    expect(await store.gc(new Set())).toEqual([]);
  });

  it('gc keys on the extension, not only the sha', async () => {
    const store = new FileStore(dir);
    fs.writeFileSync(path.join(dir, `${A}.jpg`), 'j');
    fs.writeFileSync(path.join(dir, `${A}.png`), 'p');
    expect(await store.gc(new Set([`${A}.jpg`]))).toEqual([`${A}.png`]);
  });
});
