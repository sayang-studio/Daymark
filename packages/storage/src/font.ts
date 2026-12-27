// Text as outlines, for the preview cards (M15): reads a WOFF file of TrueType outlines (what
// @fontsource ships) and turns a line of text into SVG path data, so a card's words look the same
// on any server, with no system fonts and no font service. Plain TypeScript and web streams: it
// runs on Node and on Workers alike. No kerning or ligatures (GPOS and GSUB are left out).

export class FontError extends Error {}

type Point = { x: number; y: number; on: boolean };
type Contour = Point[];

export type FontFile = {
  /** The file it was read from, where that is known. */
  name?: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  /** The glyph for a code point, or null when the file doesn't have one. */
  glyphFor(codePoint: number): number | null;
  advance(glyph: number): number;
  contours(glyph: number): Contour[];
};

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads a WOFF (version 1) font whose outlines are TrueType. */
export async function readWoff(bytes: Uint8Array): Promise<FontFile> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 44 || view.getUint32(0) !== 0x774f4646) {
    throw new FontError('Not a WOFF file');
  }
  const count = view.getUint16(12);
  const tables = new Map<string, DataView>();
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    if (!['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'loca', 'glyf'].includes(tag)) continue;
    const offset = view.getUint32(at + 4);
    const compLength = view.getUint32(at + 8);
    const origLength = view.getUint32(at + 12);
    const raw = bytes.subarray(offset, offset + compLength);
    const data = compLength < origLength ? await inflate(raw) : raw;
    tables.set(tag, new DataView(data.buffer, data.byteOffset, data.byteLength));
  }
  const table = (tag: string) => {
    const t = tables.get(tag);
    if (!t) throw new FontError(`The font has no ${tag} table`);
    return t;
  };
  return parse(table);
}

function parse(table: (tag: string) => DataView): FontFile {
  const head = table('head');
  const hhea = table('hhea');
  const hmtx = table('hmtx');
  const loca = table('loca');
  const glyf = table('glyf');
  const unitsPerEm = head.getUint16(18);
  const longLoca = head.getInt16(50) === 1;
  const metrics = hhea.getUint16(34);
  const glyphs = table('maxp').getUint16(4);
  const cmap = readCmap(table('cmap'));

  const advance = (glyph: number) => hmtx.getUint16(4 * Math.min(glyph, metrics - 1));
  const span = (glyph: number): [number, number] =>
    longLoca
      ? [loca.getUint32(glyph * 4), loca.getUint32(glyph * 4 + 4)]
      : [loca.getUint16(glyph * 2) * 2, loca.getUint16(glyph * 2 + 2) * 2];

  const contours = (glyph: number, depth = 0): Contour[] => {
    if (glyph < 0 || glyph >= glyphs || depth > 8) return [];
    const [start, end] = span(glyph);
    if (end <= start) return [];
    const n = glyf.getInt16(start);
    return n >= 0
      ? simpleGlyph(glyf, start, n)
      : compositeGlyph(glyf, start, (g) => contours(g, depth + 1));
  };

  return {
    unitsPerEm,
    ascender: hhea.getInt16(4),
    descender: hhea.getInt16(6),
    glyphFor: (cp) => {
      const g = cmap(cp);
      return g && g < glyphs ? g : null;
    },
    advance,
    contours: (glyph) => contours(glyph),
  };
}

/** The best Unicode subtable: format 12 (full range) or format 4 (the basic plane). */
function readCmap(cmap: DataView): (codePoint: number) => number {
  const count = cmap.getUint16(2);
  let best: { offset: number; format: number } | null = null;
  for (let i = 0; i < count; i++) {
    const platform = cmap.getUint16(4 + i * 8);
    const encoding = cmap.getUint16(6 + i * 8);
    const offset = cmap.getUint32(8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const format = cmap.getUint16(offset);
    if (format === 12 && best?.format !== 12) best = { offset, format };
    else if (format === 4 && !best) best = { offset, format };
  }
  if (!best) throw new FontError('The font has no Unicode character map');
  const at = best.offset;
  if (best.format === 12) {
    const groups = cmap.getUint32(at + 12);
    return (cp) => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = at + 16 + mid * 12;
        const first = cmap.getUint32(g);
        const last = cmap.getUint32(g + 4);
        if (cp < first) hi = mid - 1;
        else if (cp > last) lo = mid + 1;
        else return cmap.getUint32(g + 8) + cp - first;
      }
      return 0;
    };
  }
  const segments = cmap.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  return (cp) => {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segments; i++) {
      if (cp > cmap.getUint16(ends + i * 2)) continue;
      const start = cmap.getUint16(starts + i * 2);
      if (cp < start) return 0;
      const delta = cmap.getInt16(deltas + i * 2);
      const range = cmap.getUint16(ranges + i * 2);
      if (range === 0) return (cp + delta) & 0xffff;
      const g = cmap.getUint16(ranges + i * 2 + range + (cp - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
}

function simpleGlyph(glyf: DataView, start: number, count: number): Contour[] {
  let p = start + 10;
  const ends: number[] = [];
  for (let i = 0; i < count; i++, p += 2) ends.push(glyf.getUint16(p));
  const total = (ends[count - 1] ?? -1) + 1;
  p += 2 + glyf.getUint16(p); // instructions
  const flags: number[] = [];
  while (flags.length < total) {
    const flag = glyf.getUint8(p++);
    flags.push(flag);
    if (flag & 8) {
      for (let r = glyf.getUint8(p++); r > 0; r--) flags.push(flag);
    }
  }
  const coords = (short: number, same: number) => {
    const out: number[] = [];
    let v = 0;
    for (const flag of flags.slice(0, total)) {
      if (flag & short) {
        const d = glyf.getUint8(p++);
        v += flag & same ? d : -d;
      } else if (!(flag & same)) {
        v += glyf.getInt16(p);
        p += 2;
      }
      out.push(v);
    }
    return out;
  };
  const xs = coords(2, 16);
  const ys = coords(4, 32);
  const contours: Contour[] = [];
  let from = 0;
  for (const end of ends) {
    const contour: Contour = [];
    for (let i = from; i <= end; i++) {
      contour.push({ x: xs[i] ?? 0, y: ys[i] ?? 0, on: ((flags[i] ?? 0) & 1) === 1 });
    }
    contours.push(contour);
    from = end + 1;
  }
  return contours;
}

function compositeGlyph(
  glyf: DataView,
  start: number,
  part: (glyph: number) => Contour[],
): Contour[] {
  const out: Contour[] = [];
  let p = start + 10;
  for (;;) {
    const flags = glyf.getUint16(p);
    const glyph = glyf.getUint16(p + 2);
    p += 4;
    let dx: number;
    let dy: number;
    if (flags & 1) {
      dx = glyf.getInt16(p);
      dy = glyf.getInt16(p + 2);
      p += 4;
    } else {
      dx = glyf.getInt8(p);
      dy = glyf.getInt8(p + 1);
      p += 2;
    }
    // Point-matched placement (no ARGS_ARE_XY_VALUES) is rare in these fonts; place at the origin.
    if (!(flags & 2)) dx = dy = 0;
    const f2 = (at: number) => glyf.getInt16(at) / 16384;
    let [a, b, c, d] = [1, 0, 0, 1];
    if (flags & 8) {
      a = d = f2(p);
      p += 2;
    } else if (flags & 0x40) {
      a = f2(p);
      d = f2(p + 2);
      p += 4;
    } else if (flags & 0x80) {
      [a, b, c, d] = [f2(p), f2(p + 2), f2(p + 4), f2(p + 6)];
      p += 8;
    }
    for (const contour of part(glyph)) {
      out.push(
        contour.map((pt) => ({
          x: a * pt.x + c * pt.y + dx,
          y: b * pt.x + d * pt.y + dy,
          on: pt.on,
        })),
      );
    }
    if (!(flags & 0x20)) break;
  }
  return out;
}

/** A face as one or more files tried in order (Latin, Latin Extended, then other alphabets). */
export type Face = readonly FontFile[];

type Drawn = { char: string; file: FontFile; glyph: number };

/**
 * The glyph for each character. One no file has (an emoji, or an alphabet no font here covers) is
 * left out with the space beside it: a gap reads better than an empty box.
 */
function glyphs(face: Face, text: string): Drawn[] {
  const out: Drawn[] = [];
  let gap = false;
  const isSpace = (d: Drawn | undefined) => !d || /\s/.test(d.char);
  for (const typed of text.normalize('NFC')) {
    let char = typed;
    let cp = char.codePointAt(0) ?? 0;
    const has = (f: FontFile | undefined) => !!f?.glyphFor(cp);
    // An accent on its own comes from its letter's file, where that has it.
    const before = /\p{M}/u.test(char) ? out.at(-1)?.file : undefined;
    let file = has(before) ? before : face.find(has);
    if (!file && /\s/.test(char)) {
      // A tab, or a kind of space the font lacks.
      char = ' ';
      cp = 32;
      file = face.find(has);
    }
    if (!file) {
      gap = true;
      continue;
    }
    const drawn = { char, file, glyph: file.glyphFor(cp) ?? 0 };
    // `A 🎉 B` has two spaces once the emoji is gone, and `🎉 A` begins with one.
    if (gap && /\s/.test(char) && isSpace(out.at(-1))) continue;
    gap = false;
    out.push(drawn);
  }
  if (gap) while (out.length > 0 && isSpace(out.at(-1))) out.pop();
  return out;
}

/** Part of a line that one font file draws, starting at `x`. */
export type TextPart = { text: string; file: FontFile; x: number };

/** A line of text in parts of one file each, for a painter that takes one font file at a time. */
export function textParts(
  face: Face,
  text: string,
  { size, tracking = 0 }: TextStyle,
  x: number,
): TextPart[] {
  const parts: TextPart[] = [];
  let pen = x;
  let open = null as TextPart | null;
  for (const { char, file, glyph } of glyphs(face, text)) {
    if (open?.file === file) open.text += char;
    // A part starts with a letter: a painter may drop a space in front.
    else if (/\s/.test(char)) open = null;
    else parts.push((open = { text: char, file, x: pen }));
    pen += (file.advance(glyph) / file.unitsPerEm) * size + tracking * size;
  }
  return parts.map((p) => ({ ...p, text: p.text.trimEnd() }));
}

export type TextStyle = {
  size: number;
  /** Extra space after each character, in ems. */
  tracking?: number;
};

/** How wide a line of text is set, in pixels. */
export function measureText(face: Face, text: string, { size, tracking = 0 }: TextStyle): number {
  let width = 0;
  let n = 0;
  for (const { file, glyph } of glyphs(face, text)) {
    width += (file.advance(glyph) / file.unitsPerEm) * size;
    n++;
  }
  return width + Math.max(0, n - 1) * tracking * size;
}

/** Text without the spaces and punctuation it ends with; a loop, as `[…]+$` is slow on long runs. */
function withoutTail(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s,.;:·-]/.test(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

/** Cuts a line to fit `width`, ending it with an ellipsis: after a whole word, else inside one. */
export function fitText(face: Face, text: string, style: TextStyle, width: number): string {
  // Only what is drawn counts: an emoji leaves neither a space nor a word behind.
  const drawn = glyphs(face, text)
    .map((g) => g.char)
    .join('');
  if (measureText(face, drawn, style) <= width) return drawn;
  const words = drawn.split(' ');
  while (words.length > 1) {
    words.pop();
    const cut = `${withoutTail(words.join(' '))}…`;
    if (cut.length > 1 && measureText(face, cut, style) <= width) return cut;
  }
  const chars = [...drawn];
  while (chars.length > 1) {
    chars.pop();
    const cut = `${chars.join('').trimEnd()}…`;
    if (measureText(face, cut, style) <= width) return cut;
  }
  return '…';
}

/** Words into lines of at most `width`; a word longer than a line gets a line of its own. */
export function wrapText(face: Face, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measureText(face, next, { size }) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const r = (v: number) => String(Math.round(v * 10) / 10);

/** One step of an outline, in the coordinates it was drawn in (y down). */
export type Segment =
  | { op: 'M' | 'L'; x: number; y: number }
  | { op: 'Q'; cx: number; cy: number; x: number; y: number }
  | { op: 'Z' };

/** A line of text as outline segments, its baseline starting at (`x`, `y`), y growing down. */
export function textOutline(
  face: Face,
  text: string,
  { size, tracking = 0 }: TextStyle,
  x: number,
  y: number,
): Segment[] {
  const out: Segment[] = [];
  let pen = x;
  for (const { file, glyph } of glyphs(face, text)) {
    const scale = size / file.unitsPerEm;
    const left = pen;
    const at = (pt: { x: number; y: number }) => ({ x: left + pt.x * scale, y: y - pt.y * scale });
    for (const contour of file.contours(glyph)) contourSegments(contour, at, out);
    pen += file.advance(glyph) * scale + tracking * size;
  }
  return out;
}

/** SVG path data for a line of text whose baseline starts at (`x`, `y`). */
export function textPath(face: Face, text: string, style: TextStyle, x: number, y: number): string {
  return segmentsPath(textOutline(face, text, style, x, y));
}

/** Outline segments as SVG path data. */
export function segmentsPath(segments: readonly Segment[]): string {
  return segments
    .map((s) =>
      s.op === 'Z'
        ? 'Z'
        : s.op === 'Q'
          ? `Q${r(s.cx)} ${r(s.cy)} ${r(s.x)} ${r(s.y)}`
          : `${s.op}${r(s.x)} ${r(s.y)}`,
    )
    .join('');
}

/** One closed contour of quadratic curves; two off-curve points in a row imply one on between. */
function contourSegments(
  contour: Contour,
  at: (pt: { x: number; y: number }) => { x: number; y: number },
  out: Segment[],
): void {
  const n = contour.length;
  if (n === 0) return;
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const firstOn = contour.findIndex((pt) => pt.on);
  // With no on-curve point at all, start between the first two.
  const start =
    firstOn >= 0 ? (contour[firstOn] as Point) : mid(contour[0] as Point, contour[1 % n] as Point);
  const from = firstOn >= 0 ? firstOn : 0;
  const quad = (c: Point, p: Point) => {
    const cc = at(c);
    const pp = at(p);
    out.push({ op: 'Q', cx: cc.x, cy: cc.y, x: pp.x, y: pp.y });
  };
  out.push({ op: 'M', ...at(start) });
  let control: Point | null = null;
  for (let k = 1; k <= n; k++) {
    const pt = contour[(from + k) % n] as Point;
    if (pt.on) {
      if (control) quad(control, pt);
      else out.push({ op: 'L', ...at(pt) });
      control = null;
    } else {
      if (control) quad(control, mid(control, pt));
      control = pt;
    }
  }
  if (control) quad(control, start);
  out.push({ op: 'Z' });
}
