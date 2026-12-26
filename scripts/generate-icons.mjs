#!/usr/bin/env node
// Generates the Tauri app icon set locally from a tiny hand-written PNG encoder.
// No network access, no third-party packages, no external assets.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const iconDir = resolve(__dirname, "../src-tauri/icons");

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Palm-like motif: concentric rings with a bright centre dot on a dark tile.
function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.sqrt(dx * dx + dy * dy) / maxR;
      const angle = Math.atan2(dy, dx);

      // Base tile colour (#07080C) with a subtle radial lift.
      let red = 7 + 10 * (1 - Math.min(1, r));
      let green = 8 + 14 * (1 - Math.min(1, r));
      let blue = 12 + 26 * (1 - Math.min(1, r));

      // Orbit ring.
      const ring = Math.exp(-Math.pow((r - 0.62) / 0.075, 2));
      red += 30 * ring;
      green += 190 * ring;
      blue += 215 * ring;

      // Inner glyph: a stylised tree/leaf silhouette with two lobes.
      const lobe = Math.cos(angle * 4) * 0.12 + 0.42;
      const leaf = Math.exp(-Math.pow((r - lobe) / 0.11, 2));
      red += 25 * leaf;
      green += 200 * leaf;
      blue += 150 * leaf;

      // Centre dot.
      const dot = Math.exp(-Math.pow(r / 0.09, 2));
      red += 235 * dot;
      green += 240 * dot;
      blue += 255 * dot;

      // Rounded corner mask.
      const cornerX = Math.abs(dx) / maxR;
      const cornerY = Math.abs(dy) / maxR;
      const corner = Math.max(cornerX, cornerY);
      const alpha = corner > 0.985 ? 0 : 255;

      const i = (y * size + x) * 4;
      rgba[i] = clampByte(red);
      rgba[i + 1] = clampByte(green);
      rgba[i + 2] = clampByte(blue);
      rgba[i + 3] = alpha;
    }
  }

  return rgba;
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function buildIco(pngBuffers, sizes) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;
  for (let i = 0; i < count; i += 1) {
    const png = pngBuffers[i];
    const entry = Buffer.alloc(16);
    entry[0] = sizes[i] >= 256 ? 0 : sizes[i];
    entry[1] = sizes[i] >= 256 ? 0 : sizes[i];
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers]);
}

export function generateIcons(targetDir = iconDir) {
  mkdirSync(targetDir, { recursive: true });

  const sizes = [32, 128, 256, 512];
  const pngs = new Map();
  for (const size of sizes) {
    pngs.set(size, encodePng(size, size, renderIcon(size)));
  }

  writeFileSync(resolve(targetDir, "32x32.png"), pngs.get(32));
  writeFileSync(resolve(targetDir, "128x128.png"), pngs.get(128));
  writeFileSync(resolve(targetDir, "128x128@2x.png"), pngs.get(256));
  writeFileSync(resolve(targetDir, "icon.png"), pngs.get(512));

  const icoSizes = [32, 128, 256];
  const ico = buildIco(
    icoSizes.map((s) => pngs.get(s)),
    icoSizes,
  );
  writeFileSync(resolve(targetDir, "icon.ico"), ico);

  return { dir: targetDir, files: ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico"] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = generateIcons();
  console.log(`Generated ${result.files.length} icon files in ${result.dir}`);
  for (const file of result.files) {
    console.log(`  - ${file}`);
  }
}
