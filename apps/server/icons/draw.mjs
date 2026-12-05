// Draws Daymark's icons and social card into this folder; build.mjs copies them to the site root.
// Run after `pnpm build` (the card uses the built fonts): `node icons/draw.mjs` in apps/server.
// The icons come from icon.svg with sharp; the card from card.html with a local headless Chrome
// (CHROME may name its binary), so its type is the design's own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(here, 'icon.svg'));
const PAPER = '#f7f1ec';

const png = (size) =>
  sharp(svg, { density: 72 * (size / 32) })
    .resize(size, size)
    .png()
    .toBuffer();

/** The mark on a square of paper, for home screens that crop or round the corners themselves. */
async function tile(size, scale) {
  const mark = await png(Math.round(size * scale));
  return sharp({ create: { width: size, height: size, channels: 4, background: PAPER } })
    .composite([{ input: mark, gravity: 'center' }])
    .png()
    .toBuffer();
}

/** An ICO file holding PNG images, which every current browser reads. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

const sizes = [16, 32, 48];
writeFileSync(
  join(here, 'favicon.ico'),
  ico(await Promise.all(sizes.map(async (size) => ({ size, data: await png(size) })))),
);
writeFileSync(join(here, 'apple-touch-icon.png'), await tile(180, 0.72));
writeFileSync(join(here, 'icon-192.png'), await tile(192, 0.72));
writeFileSync(join(here, 'icon-512.png'), await tile(512, 0.72));

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = mkdtempSync(join(tmpdir(), 'daymark-card-'));
try {
  execFileSync(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--allow-file-access-from-files',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=3000',
    '--window-size=1200,630',
    `--screenshot=${join(out, 'card.png')}`,
    `file://${join(here, 'card.html')}`,
  ]);
  writeFileSync(
    join(here, 'social-card.png'),
    await sharp(join(out, 'card.png'))
      .resize(1200, 630)
      .png({ palette: true, quality: 90 })
      .toBuffer(),
  );
} finally {
  rmSync(out, { recursive: true, force: true });
}
console.log(
  'Drew favicon.ico, apple-touch-icon.png, icon-192.png, icon-512.png and social-card.png',
);
