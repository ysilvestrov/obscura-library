// Sniffs a package file by its leading bytes (PUBLISH-001).
export type FileKind = 'epub' | 'pdf' | 'png' | 'jpg';

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG = [0xff, 0xd8, 0xff];
const MIMETYPE_NAME = new TextEncoder().encode('mimetype');
const EPUB_MIMETYPE = new TextEncoder().encode('application/epub+zip');

function startsWith(bytes: Uint8Array, prefix: ArrayLike<number>, at = 0): boolean {
  if (bytes.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[at + i] !== prefix[i]) return false;
  return true;
}

// OCF: the first zip entry is `mimetype`, stored without compression, holding
// exactly `application/epub+zip`: both header sizes must be 20 and the bytes must match.
function isEpub(b: Uint8Array): boolean {
  if (!startsWith(b, ZIP_LOCAL) || b.length < 30) return false;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const method = view.getUint16(8, true);
  const compressedSize = view.getUint32(18, true);
  const uncompressedSize = view.getUint32(22, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  if (method !== 0 || compressedSize !== EPUB_MIMETYPE.length || uncompressedSize !== EPUB_MIMETYPE.length) return false;
  if (nameLength !== MIMETYPE_NAME.length) return false;
  if (!startsWith(b, MIMETYPE_NAME, 30)) return false;
  return startsWith(b, EPUB_MIMETYPE, 30 + nameLength + extraLength);
}

export function fileKind(bytes: Uint8Array): FileKind | null {
  if (isEpub(bytes)) return 'epub';
  if (startsWith(bytes, PDF)) return 'pdf';
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPG)) return 'jpg';
  return null;
}
