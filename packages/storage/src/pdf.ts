// A small PDF writer for the print kit (M37): filled and stroked outlines, gradients and JPEG
// photographs, which is all a printed Daymark page needs. Words arrive as outlines (`font.ts`),
// so no font is embedded and nothing depends on the reader's fonts. Plain TypeScript and web
// streams: the same on Node and on Workers.
import type { Segment } from './font';

/** A drawing on a page, in points from the top left (y grows down). */
export type PageItem =
  | { kind: 'fill'; segments: readonly Segment[]; color: string }
  | {
      kind: 'stroke';
      segments: readonly Segment[];
      color: string;
      width: number;
      /** Dash and gap lengths, for cut lines. */
      dash?: readonly number[];
    }
  | {
      kind: 'gradient';
      x: number;
      y: number;
      w: number;
      h: number;
      /** From and to, each 0–1 across the box. */
      from: { x: number; y: number };
      to: { x: number; y: number };
      stops: readonly { at: number; color: string }[];
    }
  /** A JPEG laid into the box; it should already have the box's proportions. */
  | { kind: 'image'; x: number; y: number; w: number; h: number; jpeg: Uint8Array };

export type Page = { width: number; height: number; items: PageItem[] };

export class PdfError extends Error {}

/** A rectangle as outline segments. */
export function rectSegments(x: number, y: number, w: number, h: number): Segment[] {
  return [
    { op: 'M', x, y },
    { op: 'L', x: x + w, y },
    { op: 'L', x: x + w, y: y + h },
    { op: 'L', x, y: y + h },
    { op: 'Z' },
  ];
}

/** A rectangle with rounded corners as outline segments. */
export function roundRectSegments(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): Segment[] {
  const k = Math.min(r, w / 2, h / 2);
  return [
    { op: 'M', x: x + k, y },
    { op: 'L', x: x + w - k, y },
    { op: 'Q', cx: x + w, cy: y, x: x + w, y: y + k },
    { op: 'L', x: x + w, y: y + h - k },
    { op: 'Q', cx: x + w, cy: y + h, x: x + w - k, y: y + h },
    { op: 'L', x: x + k, y: y + h },
    { op: 'Q', cx: x, cy: y + h, x, y: y + h - k },
    { op: 'L', x, y: y + k },
    { op: 'Q', cx: x, cy: y, x: x + k, y },
    { op: 'Z' },
  ];
}

/** `#rrggbb` as 0–1 channels. */
export function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1] ?? '0', 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number];
}

const num = (v: number) => {
  const s = (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const color = (hex: string) => rgb(hex).map(num).join(' ');

/** The size and colours of a baseline or progressive JPEG, from its frame header. */
export function jpegInfo(bytes: Uint8Array): { width: number; height: number; components: number } {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PdfError('Not a JPEG');
  let p = 2;
  while (p + 9 < bytes.length) {
    if (bytes[p] !== 0xff) {
      p++;
      continue;
    }
    const marker = bytes[p + 1] ?? 0;
    // Standalone markers carry no length.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      p += marker === 0xff ? 1 : 2;
      continue;
    }
    const length = ((bytes[p + 2] ?? 0) << 8) | (bytes[p + 3] ?? 0);
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) {
      return {
        height: ((bytes[p + 5] ?? 0) << 8) | (bytes[p + 6] ?? 0),
        width: ((bytes[p + 7] ?? 0) << 8) | (bytes[p + 8] ?? 0),
        components: bytes[p + 9] ?? 3,
      };
    }
    p += 2 + length;
  }
  throw new PdfError('No JPEG frame header');
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A PDF text string: plain ASCII as is, anything else as UTF-16 with its byte order mark. */
function pdfString(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/[\\()]/g, (c) => `\\${c}`)})`;
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return `<${hex.toUpperCase()}>`;
}

/** PDF path operators for outline segments on a page `height` tall (PDF's y grows up). */
function pathOps(segments: readonly Segment[], height: number): string {
  const out: string[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const s of segments) {
    if (s.op === 'M') {
      out.push(`${num(s.x)} ${num(height - s.y)} m`);
      [cx, cy, sx, sy] = [s.x, s.y, s.x, s.y];
    } else if (s.op === 'L') {
      out.push(`${num(s.x)} ${num(height - s.y)} l`);
      [cx, cy] = [s.x, s.y];
    } else if (s.op === 'Q') {
      // A quadratic curve as the cubic PDF draws: controls two thirds of the way to its own.
      const c1x = cx + ((s.cx - cx) * 2) / 3;
      const c1y = cy + ((s.cy - cy) * 2) / 3;
      const c2x = s.x + ((s.cx - s.x) * 2) / 3;
      const c2y = s.y + ((s.cy - s.y) * 2) / 3;
      out.push(
        `${num(c1x)} ${num(height - c1y)} ${num(c2x)} ${num(height - c2y)} ${num(s.x)} ${num(height - s.y)} c`,
      );
      [cx, cy] = [s.x, s.y];
    } else {
      out.push('h');
      [cx, cy] = [sx, sy];
    }
  }
  return out.join('\n');
}

/** Builds a PDF of `pages`; `title` goes into its document information. */
export async function pdfDocument(pages: readonly Page[], title: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const objects: (Uint8Array | null)[] = [null, null]; // 1: catalog, 2: page tree
  const add = (body: Uint8Array | string): number => {
    objects.push(typeof body === 'string' ? enc.encode(body) : body);
    return objects.length;
  };
  const stream = (dict: string, data: Uint8Array) => {
    const head = enc.encode(`<< ${dict} /Length ${String(data.byteLength)} >>\nstream\n`);
    const tail = enc.encode('\nendstream');
    const out = new Uint8Array(head.byteLength + data.byteLength + tail.byteLength);
    out.set(head, 0);
    out.set(data, head.byteLength);
    out.set(tail, head.byteLength + data.byteLength);
    return out;
  };

  const images = new Map<Uint8Array, number>();
  const pageIds: number[] = [];
  for (const page of pages) {
    const ops: string[] = [];
    const xobjects: string[] = [];
    const shadings: string[] = [];
    for (const item of page.items) {
      if (item.kind === 'fill') {
        // Words no font here can draw leave nothing to fill.
        if (item.segments.length === 0) continue;
        ops.push(`${color(item.color)} rg`, pathOps(item.segments, page.height), 'f');
      } else if (item.kind === 'stroke') {
        ops.push(
          'q',
          `${color(item.color)} RG`,
          `${num(item.width)} w`,
          `[${(item.dash ?? []).map(num).join(' ')}] 0 d`,
          pathOps(item.segments, page.height),
          'S',
          'Q',
        );
      } else if (item.kind === 'gradient') {
        // Stops from 0 to 1, with at least two, so the stitching function covers its domain.
        const sorted = [...item.stops].sort((a, b) => a.at - b.at);
        const first = sorted[0] ?? { at: 0, color: '#ffffff' };
        const last = sorted[sorted.length - 1] ?? first;
        const stops = [
          { ...first, at: 0 },
          ...sorted.filter((s) => s.at > 0 && s.at < 1),
          { ...last, at: 1 },
        ];
        const segment = (a: { color: string }, b: { color: string }) =>
          `<< /FunctionType 2 /Domain [0 1] /C0 [${color(a.color)}] /C1 [${color(b.color)}] /N 1 >>`;
        const pairs = stops.slice(1).map((s, i) => segment(stops[i] as { color: string }, s));
        const fn =
          pairs.length === 1
            ? pairs[0]
            : `<< /FunctionType 3 /Domain [0 1] /Functions [${pairs.join(' ')}] /Bounds [${stops
                .slice(1, -1)
                .map((s) => num(s.at))
                .join(' ')}] /Encode [${pairs.map(() => '0 1').join(' ')}] >>`;
        const x0 = item.x + item.from.x * item.w;
        const y0 = page.height - (item.y + item.from.y * item.h);
        const x1 = item.x + item.to.x * item.w;
        const y1 = page.height - (item.y + item.to.y * item.h);
        const id = add(
          `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${[x0, y0, x1, y1].map(num).join(' ')}] /Function ${fn ?? ''} /Extend [true true] >>`,
        );
        const name = `Sh${String(shadings.length + 1)}`;
        shadings.push(`/${name} ${String(id)} 0 R`);
        ops.push(
          'q',
          `${num(item.x)} ${num(page.height - item.y - item.h)} ${num(item.w)} ${num(item.h)} re W n`,
          `/${name} sh`,
          'Q',
        );
      } else {
        let id = images.get(item.jpeg);
        if (id === undefined) {
          const info = jpegInfo(item.jpeg);
          const space =
            info.components === 1
              ? '/DeviceGray'
              : info.components === 4
                ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]'
                : '/DeviceRGB';
          id = add(
            stream(
              `/Type /XObject /Subtype /Image /Width ${String(info.width)} /Height ${String(info.height)} /ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode`,
              item.jpeg,
            ),
          );
          images.set(item.jpeg, id);
        }
        const name = `Im${String(id)}`;
        if (!xobjects.some((x) => x.startsWith(`/${name} `))) {
          xobjects.push(`/${name} ${String(id)} 0 R`);
        }
        ops.push(
          'q',
          `${num(item.w)} 0 0 ${num(item.h)} ${num(item.x)} ${num(page.height - item.y - item.h)} cm`,
          `/${name} Do`,
          'Q',
        );
      }
    }
    const content = add(stream('/Filter /FlateDecode', await deflate(enc.encode(ops.join('\n')))));
    const resources = [
      xobjects.length ? `/XObject << ${xobjects.join(' ')} >>` : '',
      shadings.length ? `/Shading << ${shadings.join(' ')} >>` : '',
    ].join(' ');
    pageIds.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << ${resources} >> /Contents ${String(content)} 0 R >>`,
      ),
    );
  }
  objects[0] = enc.encode('<< /Type /Catalog /Pages 2 0 R >>');
  objects[1] = enc.encode(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pageIds.length)} >>`,
  );
  const info = add(`<< /Title ${pdfString(title)} /Producer (Daymark) >>`);

  // The file: header, numbered objects, then the table of where each starts.
  // A comment of bytes above 127 on the second line tells readers the file is binary.
  const header = new Uint8Array([...enc.encode('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const parts: Uint8Array[] = [header];
  let offset = header.byteLength;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const head = enc.encode(`${String(i + 1)} 0 obj\n`);
    const tail = enc.encode('\nendobj\n');
    const b = body ?? new Uint8Array();
    parts.push(head, b, tail);
    offset += head.byteLength + b.byteLength + tail.byteLength;
  });
  const xref = [
    'xref',
    `0 ${String(objects.length + 1)}`,
    '0000000000 65535 f ',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info ${String(info)} 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  parts.push(enc.encode(xref));
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
