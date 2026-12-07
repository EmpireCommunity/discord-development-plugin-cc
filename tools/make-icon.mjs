#!/usr/bin/env node
// Draws the plugin icon (plugins/discord-dev/.claude-plugin/icon.png): a speech bubble holding
// code brackets on an indigo tile. Original artwork, not Discord's logo. No dependencies.
// Usage: node tools/make-icon.mjs [size]   (default 1024; the plugin directory accepts 512-2048)

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const size = Number(process.argv[2] ?? 1024);
if (!Number.isInteger(size) || size < 512 || size > 2048) {
  console.error('size must be an integer from 512 to 2048');
  process.exit(2);
}
const out = resolve(import.meta.dirname, '../plugins/discord-dev/.claude-plugin/icon.png');

// Geometry is defined on a 1024 grid and scaled.
const k = size / 1024;
const SS = 4; // supersamples per axis

const top = [88, 101, 242]; // tile gradient, top
const bottom = [52, 40, 160]; // tile gradient, bottom
const ink = [71, 82, 196]; // brackets inside the bubble
const white = [255, 255, 255];

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const segDist = (x, y, [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
};
const inTriangle = (x, y, [a, b, c]) => {
  const s = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

const strokes = [
  { w: 46, pts: [[420, 400], [336, 482], [420, 564]] }, // <
  { w: 46, pts: [[604, 400], [688, 482], [604, 564]] }, // >
  { w: 40, pts: [[542, 392], [482, 572]] }, // /
];
const inStroke = (x, y) =>
  strokes.some(({ w, pts }) => pts.slice(1).some((p, i) => segDist(x, y, pts[i], p) <= w / 2));
const tail = [[300, 660], [262, 820], [440, 690]];

// Returns [r, g, b, a] for one sample on the 1024 grid.
const sample = (x, y) => {
  if (!inRoundRect(x, y, 0, 0, 1024, 1024, 224)) return null;
  const inBubble = inRoundRect(x, y, 196, 250, 828, 714, 132) || inTriangle(x, y, tail);
  if (inBubble) return inStroke(x, y) ? ink : white;
  const t = y / 1024;
  return top.map((c, i) => c + (bottom[i] - c) * t);
};

const rows = [];
for (let py = 0; py < size; py++) {
  const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
  for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const c = sample((px + (sx + 0.5) / SS) / k, (py + (sy + 0.5) / SS) / k);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = 1 + px * 4;
    if (a) { row[o] = Math.round(r / a); row[o + 1] = Math.round(g / a); row[o + 2] = Math.round(b / a); }
    row[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  rows.push(row);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(out, png);
console.log(`wrote ${out} (${size}x${size}, ${png.length} bytes)`);
