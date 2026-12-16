// Generates the smallest valid sample files for the publish tests:
//   node test/fixtures/make.mjs
// Output is deterministic (fixed timestamps, no dependencies); the files are committed.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const dir = new URL('./', import.meta.url);

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}

// Zip with stored (uncompressed) entries, in order. OCF: `mimetype` first, stored,
// without an extra field.
function storedZip(entries) {
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 12 << 5 | 16;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const crc = crc32(data);
    const local = Buffer.concat([
      u32(0x04034b50), u16(10), u16(0), u16(0), u16(DOS_TIME), u16(DOS_DATE),
      u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), nameBytes, data,
    ]);
    centrals.push(Buffer.concat([
      u32(0x02014b50), u16(20), u16(10), u16(0), u16(0), u16(DOS_TIME), u16(DOS_DATE),
      u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), nameBytes,
    ]));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(central.length), u32(offset), u16(0),
  ]);
  return Buffer.concat([...locals, central, end]);
}

const epub = storedZip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
    '<rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['book.opf',
    '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:0b7e2a52-6f0e-4a8e-9d0c-1f2a3b4c5d6e</dc:identifier>' +
    '<dc:title>Test</dc:title><dc:language>uk</dc:language><meta property="dcterms:modified">2026-12-16T00:00:00Z</meta></metadata>' +
    '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>' +
    '<spine><itemref idref="nav"/></spine></package>'],
  ['nav.xhtml',
    '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">' +
    '<head><title>Test</title></head><body><nav epub:type="toc"><ol><li><a href="nav.xhtml">Test</a></li></ol></nav></body></html>'],
]);

// One empty page; xref offsets computed from the actual bytes.
function minPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// 1×1 PNG, 8-bit greyscale.
function pngChunk(type, data) {
  const t = Buffer.from(type, 'latin1');
  return Buffer.concat([u32be(data.length), t, data, u32be(crc32(Buffer.concat([t, data])))]);
}
function u32be(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk('IHDR', Buffer.concat([u32be(1), u32be(1), Buffer.from([8, 0, 0, 0, 0])])),
  pngChunk('IDAT', deflateSync(Buffer.from([0, 0x80]))),
  pngChunk('IEND', Buffer.alloc(0)),
]);

// 1×1 greyscale baseline JPEG, mid-grey: one 8×8 block whose DC difference and AC
// coefficients are all zero. Each Huffman table holds a single 1-bit code "0" (DC
// category 0, AC end-of-block), so the scan is the bits "00" padded with ones.
function marker(code, payload) {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, code]), len, payload]);
}
const oneCodeTable = (tableClassAndId) =>
  Buffer.concat([Buffer.from([tableClassAndId, 1]), Buffer.alloc(15), Buffer.from([0])]);
const jpg = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  marker(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])),
  marker(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)])),
  marker(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
  marker(0xc4, Buffer.concat([oneCodeTable(0x00), oneCodeTable(0x10)])),
  marker(0xda, Buffer.from([1, 1, 0x00, 0, 63, 0])),
  Buffer.from([0x3f, 0xff, 0xd9]),
]);

writeFileSync(new URL('min.epub', dir), epub);
writeFileSync(new URL('min.pdf', dir), minPdf());
writeFileSync(new URL('cover.png', dir), png);
writeFileSync(new URL('cover.jpg', dir), jpg);
