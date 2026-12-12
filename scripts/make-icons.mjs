/**
 * Draws assets/icons/icon-{16,32,48,128}.png with no dependencies: shapes are rasterised
 * into an RGBA buffer with supersampling and written as PNG with node:zlib.
 *
 * The mark: a rounded square in a calm blue-green holding a bold white "T" over a short
 * title line. No red and no triangle, so it cannot be taken for YouTube's logo.
 * The 128 px icon keeps its art inside 96x96 and leaves 16 px of transparent padding, as
 * the store asks. Run with `node scripts/make-icons.mjs`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "assets", "icons");

const BACKGROUND = [0x1f, 0x6f, 0x8b];
const WHITE = [0xff, 0xff, 0xff];
const SAMPLES = 8; // per axis, so 64 samples per pixel

/** Shapes in unit coordinates of the art box, drawn in order. */
const RADIUS = 0.22;
const MARKS = [
  { x0: 0.2, y0: 0.21, x1: 0.8, y1: 0.4 }, // top bar of the T
  { x0: 0.41, y0: 0.21, x1: 0.59, y1: 0.68 }, // stem of the T
  { x0: 0.2, y0: 0.76, x1: 0.62, y1: 0.85 }, // the title line
];

function insideSquare(u, v) {
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  const cx = Math.min(Math.max(u, RADIUS), 1 - RADIUS);
  const cy = Math.min(Math.max(v, RADIUS), 1 - RADIUS);
  return (u - cx) ** 2 + (v - cy) ** 2 <= RADIUS ** 2;
}

function insideMark(u, v) {
  return MARKS.some((m) => u >= m.x0 && u <= m.x1 && v >= m.y0 && v <= m.y1);
}

/** RGBA pixels (straight alpha) of the icon at `size`, art box `box` centred in it. */
export function render(size, box) {
  const pixels = Buffer.alloc(size * size * 4);
  const offset = (size - box) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const u = (x + (sx + 0.5) / SAMPLES - offset) / box;
          const v = (y + (sy + 0.5) / SAMPLES - offset) / box;
          if (!insideSquare(u, v)) continue;
          bg++;
          if (insideMark(u, v)) fg++;
        }
      }
      const total = SAMPLES * SAMPLES;
      const alpha = bg / total;
      const i = (y * size + x) * 4;
      if (bg === 0) continue;
      const mix = fg / bg; // share of the covered samples that are white
      for (let c = 0; c < 3; c++) {
        pixels[i + c] = Math.round(BACKGROUND[c] * (1 - mix) + WHITE[c] * mix);
      }
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

export function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const box = size === 128 ? 96 : size;
  const file = join(outDir, `icon-${size}.png`);
  writeFileSync(file, encodePng(size, render(size, box)));
  console.log(`wrote ${file}`);
}
