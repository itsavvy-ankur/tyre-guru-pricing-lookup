// Regenerates the PNG app icons (web/icons/icon-192.png, icon-512.png) without any image library.
import fs from 'node:fs';
import zlib from 'node:zlib';

const BG = [0x0e, 0x0f, 0x12];
const FG = [0xf5, 0xa6, 0x23];

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// Coverage of a ring of radius r and thickness t at distance d from the centre, antialiased over one pixel.
const ring = (d, r, t) => Math.max(0, Math.min(1, t / 2 - Math.abs(d - r) + 0.5));

function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const s = size / 512;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
      const a = Math.max(ring(d, 150 * s, 44 * s), ring(d, 52 * s, 24 * s));
      const at = y * (size * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) raw[at + c] = Math.round(BG[c] + (FG[c] - BG[c]) * a);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) fs.writeFileSync(new URL(`../web/icons/icon-${size}.png`, import.meta.url), png(size));
console.log('Wrote web/icons/icon-192.png and icon-512.png');
