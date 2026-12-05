// A deck's next moment as a greyscale PNG for e-ink frames (M29): black words on white, sized to
// the frame. No dependency and no sharp, so Node and Workers paint the same picture: the words
// are the card's font outlines (`textPath`), filled here by a small scanline rasteriser.
import { themePreset } from '@daymark/core';

import { grayPng } from './backdrop';
import { nearestFace, type FaceLoader } from './card';
import { measureText, textPath, type Face } from './font';

/** What the frame shows: the deck's name, the moment, the big number and its unit, the date. */
export type EinkSpec = {
  label: string;
  title: string;
  /** The number, such as `42`; or words, such as `Today`, with no unit. */
  big: string;
  unit: string;
  line: string;
};

export const EINK_DEFAULT = { width: 800, height: 480 } as const;
export const EINK_MIN = 100;
export const EINK_MAX = 2000;

type Edge = { x0: number; y0: number; x1: number; y1: number; dir: 1 | -1 };

/** The edges of SVG path data made of M, L, Q and Z, with curves cut into short lines. */
export function pathEdges(d: string): Edge[] {
  const edges: Edge[] = [];
  let start = { x: 0, y: 0 };
  let pen = { x: 0, y: 0 };
  const line = (x: number, y: number) => {
    if (y !== pen.y) {
      edges.push(
        y > pen.y
          ? { x0: pen.x, y0: pen.y, x1: x, y1: y, dir: 1 }
          : { x0: x, y0: y, x1: pen.x, y1: pen.y, dir: -1 },
      );
    }
    pen = { x, y };
  };
  for (const [, cmd, args] of d.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = (args ?? '')
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === 'M') {
      pen = { x: n[0] ?? 0, y: n[1] ?? 0 };
      start = pen;
    } else if (cmd === 'L') {
      line(n[0] ?? 0, n[1] ?? 0);
    } else if (cmd === 'Q') {
      const [cx = 0, cy = 0, x = 0, y = 0] = n;
      const from = pen;
      const steps = Math.max(2, Math.min(16, Math.ceil(Math.hypot(x - from.x, y - from.y) / 3)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        line(
          u * u * from.x + 2 * u * t * cx + t * t * x,
          u * u * from.y + 2 * u * t * cy + t * t * y,
        );
      }
    } else {
      line(start.x, start.y);
    }
  }
  return edges;
}

const SUB = 4;

/**
 * Ink coverage (0–1) of `width` × `height` pixels under the edges, filled by the non-zero rule as
 * TrueType outlines are. Four sub-rows a pixel and exact span ends give smooth letters.
 */
export function rasterise(edges: readonly Edge[], width: number, height: number): Float32Array {
  const cover = new Float32Array(width * height);
  const sorted = [...edges].sort((a, b) => a.y0 - b.y0);
  let next = 0;
  let active: Edge[] = [];
  const crossings: { x: number; dir: number }[] = [];
  for (let row = 0; row < height * SUB; row++) {
    const y = (row + 0.5) / SUB;
    while (next < sorted.length && (sorted[next] as Edge).y0 <= y)
      active.push(sorted[next++] as Edge);
    active = active.filter((e) => e.y1 > y);
    crossings.length = 0;
    for (const e of active) {
      if (e.y0 > y) continue;
      crossings.push({ x: e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir });
    }
    crossings.sort((a, b) => a.x - b.x);
    const base = Math.floor(row / SUB) * width;
    let winding = 0;
    for (let i = 0; i < crossings.length - 1; i++) {
      winding += (crossings[i] as { dir: number }).dir;
      if (winding === 0) continue;
      const a = Math.max(0, (crossings[i] as { x: number }).x);
      const b = Math.min(width, (crossings[i + 1] as { x: number }).x);
      if (b <= a) continue;
      const first = Math.floor(a);
      const last = Math.min(width - 1, Math.floor(b));
      if (first === last) {
        cover[base + first] = (cover[base + first] ?? 0) + (b - a) / SUB;
        continue;
      }
      cover[base + first] = (cover[base + first] ?? 0) + (first + 1 - a) / SUB;
      for (let x = first + 1; x < last; x++) cover[base + x] = (cover[base + x] ?? 0) + 1 / SUB;
      if (last < width) cover[base + last] = (cover[base + last] ?? 0) + (b - last) / SUB;
    }
  }
  return cover;
}

/** Shrinks a size until the text fits, then cuts it with an ellipsis. */
function fitted(face: Face, text: string, size: number, width: number, tracking = 0) {
  let s = size;
  while (s > size * 0.6 && measureText(face, text, { size: s, tracking }) > width) s *= 0.92;
  if (measureText(face, text, { size: s, tracking }) <= width) return { text, size: s };
  const chars = [...text];
  while (chars.length > 1) {
    chars.pop();
    const cut = `${chars.join('').trimEnd()}…`;
    if (measureText(face, cut, { size: s, tracking }) <= width) return { text: cut, size: s };
  }
  return { text: '…', size: s };
}

/** The picture: greyscale PNG bytes of `width` × `height`. */
export async function einkPng(
  faces: FaceLoader,
  spec: EinkSpec,
  width: number = EINK_DEFAULT.width,
  height: number = EINK_DEFAULT.height,
): Promise<Uint8Array> {
  const { display, body } = themePreset('classic').tokens;
  // The number in the light body face: the display face's old-style figures dip below the line.
  const [serif, sans, light] = await Promise.all([
    faces(nearestFace(display, 500, 'normal')),
    faces(nearestFace(body, 400, 'normal')),
    faces(nearestFace(body, 300, 'normal')),
  ]);
  const unit = Math.min(width, height);
  const margin = Math.round(unit * 0.07);
  const room = width - 2 * margin;
  const paths: string[] = [];

  const labelTracking = 0.16;
  const label = fitted(sans, spec.label.toUpperCase(), unit * 0.055, room, labelTracking);
  const labelY = margin + label.size * 0.8;
  paths.push(
    textPath(sans, label.text, { size: label.size, tracking: labelTracking }, margin, labelY),
  );

  const title = fitted(serif, spec.title, unit * 0.12, room);
  const titleY = labelY + title.size * 1.25;
  paths.push(textPath(serif, title.text, { size: title.size }, margin, titleY));

  const lineSize = unit * 0.06;
  const lineY = height - margin;
  const line = fitted(sans, spec.line, lineSize, room);
  paths.push(textPath(sans, line.text, { size: line.size }, margin, lineY));

  // The big number fills what is left between the title and the date, and the frame's width.
  const gap = unit * 0.04;
  const space = lineY - line.size * 1.4 - titleY;
  let bigSize = Math.max(unit * 0.1, space * 0.85);
  const unitSize = () => Math.max(lineSize, bigSize * 0.22);
  const across = () =>
    measureText(light, spec.big, { size: bigSize }) +
    (spec.unit ? gap + measureText(sans, spec.unit, { size: unitSize() }) : 0);
  while (bigSize > unit * 0.08 && across() > room) bigSize *= 0.94;
  const bigY = titleY + (space + bigSize * 0.7) / 2;
  paths.push(textPath(light, spec.big, { size: bigSize }, margin, bigY));
  if (spec.unit) {
    const x = margin + measureText(light, spec.big, { size: bigSize }) + gap;
    paths.push(textPath(sans, spec.unit, { size: unitSize() }, x, bigY));
  }

  const cover = rasterise(pathEdges(paths.join('')), width, height);
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = 255 - Math.round(Math.min(1, cover[i] ?? 0) * 255);
  }
  return grayPng(width, height, pixels);
}
