// The card's backdrop as a PNG, for Cloudflare Workers, where the Images binding draws pictures
// and text but no SVG: the scrim (over a photograph), or the gradient of a card without one, as
// pixels. On Node, sharp paints the same gradients from `cardSvg`. No dependency: a PNG is a few
// chunks around zlib data, which `CompressionStream` writes on every runtime.
import { crc32 } from '@daymark/core';

import { CARD_HEIGHT, CARD_WIDTH, type CardLayout } from './card';

type Rgba = [number, number, number, number];
type Stop = [offset: number, color: string, alpha: number];

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

function at(stops: readonly Stop[], t: number): Rgba {
  const x = Math.min(1, Math.max(0, t));
  let i = 0;
  while (i < stops.length - 2 && x > (stops[i + 1] as Stop)[0]) i++;
  const [o0, c0, a0] = stops[i] as Stop;
  const [o1, c1, a1] = stops[i + 1] ?? (stops[i] as Stop);
  const f = o1 === o0 ? 0 : (x - o0) / (o1 - o0);
  const p = rgb(c0);
  const q = rgb(c1);
  return [
    p[0] + (q[0] - p[0]) * f,
    p[1] + (q[1] - p[1]) * f,
    p[2] + (q[2] - p[2]) * f,
    a0 + (a1 - a0) * f,
  ];
}

/** `top` over `bottom`, straight (not premultiplied) alpha. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3] + bottom[3] * (1 - top[3]);
  if (a === 0) return [0, 0, 0, 0];
  const mix = (i: 0 | 1 | 2) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a;
  return [mix(0), mix(1), mix(2), a];
}

/** The same gradients `cardSvg` draws, pixel by pixel. */
function pixel(layout: CardLayout, x: number, y: number): Rgba {
  const t = layout.theme;
  const v = y / (CARD_HEIGHT - 1);
  if (layout.background === 'private') {
    return at(
      [
        [0, t.ink, 1],
        [0.38, t.glow[0], 1],
        [0.7, t.glow[1], 1],
        [1, t.ink, 1],
      ],
      v,
    );
  }
  let colour: Rgba = [0, 0, 0, 0];
  if (layout.background === 'glow') {
    // Along the line from (0.3, 0) to (0.7, 1) in the card's own proportions, as the SVG's.
    const u = x / (CARD_WIDTH - 1);
    const d = ((u - 0.3) * 0.4 + v * 1) / (0.4 * 0.4 + 1);
    colour = at(
      [
        [0, t.glow[0], 1],
        [0.48, t.glow[1], 1],
        [0.72, t.glow[2], 1],
        [1, t.ink, 1],
      ],
      d,
    );
    const r = Math.hypot(u - 0.7, v - 0.3) / 0.9;
    colour = over(
      at(
        [
          [0, t.ink, 0],
          [1, t.ink, 0.55],
        ],
        r,
      ),
      colour,
    );
  }
  const scrim = at(
    [
      [0, t.ink, 0.55],
      [0.26, t.ink, 0.08],
      [0.5, t.ink, 0.3],
      [1, t.ink, Math.max(0.75, t.scrim)],
    ],
    v,
  );
  colour = over(scrim, colour);
  for (const rule of layout.rules) {
    if (x >= rule.x && x < rule.x + rule.width && y >= rule.y && y < rule.y + 2) {
      colour = [...rgb(rule.color), 1];
    }
  }
  return colour;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)));
  return out;
}

/** An RGBA PNG of `width` × `height` from a function of each pixel (channels 0–255, alpha 0–1). */
export async function png(
  width: number,
  height: number,
  colour: (x: number, y: number) => Rgba,
): Promise<Uint8Array> {
  const row = width * 4 + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0; // no filter
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = colour(x, y);
      const i = y * row + 1 + x * 4;
      raw[i] = Math.round(r);
      raw[i + 1] = Math.round(g);
      raw[i + 2] = Math.round(b);
      raw[i + 3] = Math.round(a * 255);
    }
  }
  const header = new Uint8Array(13);
  const h = new DataView(header.buffer);
  h.setUint32(0, width);
  h.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

/** The card's backdrop: transparent where a photograph shows through, opaque without one. */
export function cardBackdrop(layout: CardLayout): Promise<Uint8Array> {
  return png(CARD_WIDTH, CARD_HEIGHT, (x, y) => pixel(layout, x, y));
}
