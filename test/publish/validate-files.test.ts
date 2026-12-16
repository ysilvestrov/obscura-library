import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileKind } from '../../src/publish/validate-files.js';

const fixture = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)));

// A local zip header for a stored entry: signature, version, flags, method, time,
// date, crc, sizes, name length, extra length, then name, extra and data.
function zipEntry(name: string, data: string, opts: { method?: number; extra?: number[] } = {}): Uint8Array {
  const extra = opts.extra ?? [];
  const n = Buffer.from(name, 'latin1');
  const d = Buffer.from(data, 'latin1');
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(10, 4);
  h.writeUInt16LE(opts.method ?? 0, 8);
  h.writeUInt32LE(d.length, 18);
  h.writeUInt32LE(d.length, 22);
  h.writeUInt16LE(n.length, 26);
  h.writeUInt16LE(extra.length, 28);
  return new Uint8Array(Buffer.concat([h, n, Buffer.from(extra), d]));
}

describe('fileKind', () => {
  it.each([
    ['min.epub', 'epub'],
    ['min.pdf', 'pdf'],
    ['cover.png', 'png'],
    ['cover.jpg', 'jpg'],
  ])('%s → %s', (name, kind) => {
    expect(fileKind(fixture(name))).toBe(kind);
  });

  it('accepts a stored mimetype entry with an extra field', () => {
    expect(fileKind(zipEntry('mimetype', 'application/epub+zip', { extra: [1, 2, 3, 4] }))).toBe('epub');
  });

  it('rejects a zip whose first entry is not mimetype', () => {
    expect(fileKind(zipEntry('META-INF/container.xml', 'application/epub+zip'))).toBe(null);
  });

  it('rejects a compressed mimetype entry', () => {
    expect(fileKind(zipEntry('mimetype', 'application/epub+zip', { method: 8 }))).toBe(null);
  });

  it('rejects a mimetype entry with other content', () => {
    expect(fileKind(zipEntry('mimetype', 'application/zip'))).toBe(null);
  });

  it('rejects a mimetype entry with trailing bytes and matching sizes', () => {
    expect(fileKind(zipEntry('mimetype', 'application/epub+zipX'))).toBe(null);
  });

  it('accepts the exact mimetype entry', () => {
    expect(fileKind(zipEntry('mimetype', 'application/epub+zip'))).toBe('epub');
  });

  it('rejects a zip cut inside the mimetype content', () => {
    expect(fileKind(zipEntry('mimetype', 'application/epub+zi'))).toBe(null);
  });

  it('rejects a bare zip signature', () => {
    expect(fileKind(bytes([0x50, 0x4b, 0x03, 0x04]))).toBe(null);
  });

  it('rejects %PDF without the dash', () => {
    expect(fileKind(bytes('%PDF'))).toBe(null);
  });

  it('accepts %PDF- alone', () => {
    expect(fileKind(bytes('%PDF-'))).toBe('pdf');
  });

  it('rejects a PNG signature cut by one byte', () => {
    expect(fileKind(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]))).toBe(null);
  });

  it('accepts FF D8 FF and rejects FF D8', () => {
    expect(fileKind(bytes([0xff, 0xd8, 0xff]))).toBe('jpg');
    expect(fileKind(bytes([0xff, 0xd8]))).toBe(null);
  });

  it('rejects GIF and empty input', () => {
    expect(fileKind(bytes('GIF89a'))).toBe(null);
    expect(fileKind(new Uint8Array(0))).toBe(null);
  });
});
