#!/usr/bin/env node
/**
 * The lowest alpha in a PNG, or in every PNG of a folder: 255 means no pixel
 * is see-through at all, which is what Apple asks of an app icon (it refuses
 * the upload otherwise, ITMS-90717, after the whole build has been made).
 *
 *   node scripts/png-alpha.mjs FILE-OR-FOLDER [--opaque]
 *
 * Prints each file's lowest alpha. With --opaque, exits 1 naming every file
 * that has a pixel below 255.
 *
 * Reads what `tauri icon` and a browser's screenshot write: 8-bit RGB or
 * RGBA, not interlaced. Anything else is refused by name, not guessed at.
 * Node's own zlib inflates it; there is no image library.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The lowest alpha value among a PNG's pixels (255 for a PNG with no alpha channel). */
export function lowestAlpha(png, name = 'png') {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error(`${name}: not a PNG`);
  let at = 8;
  let header = null;
  const data = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] };
    else if (type === 'IDAT') data.push(body);
    else if (type === 'tRNS') throw new Error(`${name}: transparency by a tRNS chunk is not read`);
    at += 12 + length;
  }
  if (!header) throw new Error(`${name}: no IHDR`);
  if (header.depth !== 8 || header.interlace !== 0 || (header.colour !== 2 && header.colour !== 6)) {
    throw new Error(`${name}: only 8-bit RGB or RGBA, not interlaced, is read (depth ${header.depth}, colour type ${header.colour}, interlace ${header.interlace})`);
  }
  if (header.colour === 2) return 255;

  const bpp = 4;
  const stride = header.width * bpp;
  const raw = inflateSync(Buffer.concat(data));
  if (raw.length !== (stride + 1) * header.height) throw new Error(`${name}: its pixels are ${raw.length} bytes, not the ${(stride + 1) * header.height} its size says`);
  let lowest = 255;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bpp ? line[x - bpp] : 0;
      const up = previous[x];
      const upLeft = x >= bpp ? previous[x - bpp] : 0;
      let add;
      if (filter === 0) add = 0;
      else if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left); const pb = Math.abs(p - up); const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else throw new Error(`${name}: unknown filter ${filter} on row ${y}`);
      line[x] = (line[x] + add) & 0xff;
    }
    for (let x = 3; x < stride; x += bpp) if (line[x] < lowest) lowest = line[x];
    previous = line;
  }
  return lowest;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opaque = args.includes('--opaque');
  const [target] = args.filter((a) => a !== '--opaque');
  if (!target) throw new Error('png-alpha: give a PNG or a folder of them');
  const files = statSync(target).isDirectory()
    ? readdirSync(target).filter((f) => f.toLowerCase().endsWith('.png')).sort().map((f) => join(target, f))
    : [target];
  if (!files.length) throw new Error(`png-alpha: no PNG in ${target}`);
  const short = [];
  for (const file of files) {
    const lowest = lowestAlpha(readFileSync(file), file);
    console.log(`${String(lowest).padStart(3)}  ${file}`);
    if (lowest < 255) short.push(file);
  }
  if (opaque && short.length) {
    console.error(`\npng-alpha: ${short.length} of ${files.length} have a pixel that is not fully opaque:\n  ${short.join('\n  ')}`);
    process.exit(1);
  }
}
