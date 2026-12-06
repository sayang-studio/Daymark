// The print kit (M37): a poster of one moment, a sheet of place cards and an advent calendar's
// doors, laid out on paper in the deck's theme with its fonts as outlines and a QR code. This file
// only lays pages out (pure, the same on Node and Workers); `pdf.ts` writes them as a PDF and
// `pageSvg` draws one for the share dialog's preview. Photographs arrive already cut at their
// focus point to the box `posterPhotoBox` names (sharp on Node, the Images binding on Workers).
import { hasItalic, type PaperSize, type Theme } from '@daymark/core';
import { encode } from 'uqr';

import { nearestFace, type FaceKey, type FaceLoader } from './card';
import { measureText, segmentsPath, textOutline, type Face, type Segment } from './font';
import { rectSegments, rgb, roundRectSegments, type Page, type PageItem } from './pdf';

/** Paper sizes in points, portrait. */
const PAPER: Record<PaperSize, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  a3: { width: 841.89, height: 1190.55 },
};
const MARGIN = 40;

export type PrintTheme = Pick<Theme, 'ink' | 'accent' | 'display' | 'body' | 'headline'> & {
  glow: readonly [string, string, string];
};

/** One moment as it goes on paper; for a covered moment, only its cover. */
export type PrintMoment = {
  /** Small, at the top: the deck's name. */
  label: string;
  title: string;
  /** `Friday 12 February 2027 · 14:05`, or `Revealed on 18 December` for a covered moment. */
  date: string;
  /** `68 days to go, as of 6 December 2026`, when asked for. */
  days: string | null;
  theme: PrintTheme;
  /** Where the QR code leads. */
  url: string;
  covered: boolean;
};

export type PrintSpec =
  | {
      kind: 'poster';
      size: PaperSize;
      moment: PrintMoment;
      /** The photograph as a JPEG cut to `posterPhotoBox`, or null for the theme's gradient. */
      photo: Uint8Array | null;
    }
  | { kind: 'cards'; size: PaperSize; moment: PrintMoment }
  | {
      kind: 'advent';
      size: PaperSize;
      label: string;
      theme: PrintTheme;
      /** One door per moment with a reveal, in order: its day and its moment's address. */
      doors: readonly { day: string; url: string }[];
    };

const WHITE = '#ffffff';

/**
 * Cuts a photograph around its focus point to `width` × `height` pixels, as a JPEG for the PDF:
 * sharp on Node, the Images binding on Workers.
 */
export type PhotoCutter = (
  photo: Uint8Array,
  focus: { x: number; y: number },
  width: number,
  height: number,
) => Promise<Uint8Array>;

/**
 * Where to cut a `width` × `height` photograph so it covers `outW` × `outH` around its focus
 * point: scale it to cover, then take the box centred on the focus, kept inside the photograph.
 */
export function focusCrop(
  width: number,
  height: number,
  focus: { x: number; y: number },
  outW: number,
  outH: number,
): { width: number; height: number; left: number; top: number } {
  const scale = Math.max(outW / width, outH / height);
  const w = Math.max(outW, Math.round(width * scale));
  const h = Math.max(outH, Math.round(height * scale));
  const clamp = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), max);
  return {
    width: w,
    height: h,
    left: clamp(focus.x * w - outW / 2, w - outW),
    top: clamp(focus.y * h - outH / 2, h - outH),
  };
}

/** Relative luminance, for choosing a colour that shows on white paper. */
function luminance(hex: string): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(hex).map(lin) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrastOnWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

/** `a` mixed with `b`, `t` of the way. */
function mix(a: string, b: string, t: number): string {
  const ca = rgb(a);
  const cb = rgb(b);
  return `#${ca
    .map((v, i) =>
      Math.round((v + ((cb[i] ?? 0) - v) * t) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** The colours a theme prints in: its ink for words, its accent where it shows on white. */
export function printColours(theme: Pick<PrintTheme, 'ink' | 'accent'>) {
  const soft = mix(theme.ink, WHITE, 0.22);
  return {
    text: theme.ink,
    // Lighter words, still at 4.5:1 on white; the theme's ink is dark enough in every theme.
    soft: contrastOnWhite(soft) >= 4.5 ? soft : theme.ink,
    // A pale accent (Quiet's, Party's yellow) would vanish on paper: then the ink draws it.
    accent: contrastOnWhite(theme.accent) >= 1.8 ? theme.accent : theme.ink,
    cut: '#d9cfc9',
  };
}

/** Where a poster's photograph goes, in points: the server cuts the photograph to this. */
export function posterPhotoBox(size: PaperSize): { x: number; y: number; w: number; h: number } {
  const { width, height } = PAPER[size];
  const k = width / PAPER.a4.width;
  const m = MARGIN * k;
  return { x: m, y: m, w: width - 2 * m, h: Math.round(height * 0.56) };
}

/** A QR code's dark modules as one outline, `size` points square, its top left at (x, y). */
export function qrSegments(text: string, x: number, y: number, size: number): Segment[] {
  const { data, size: modules } = encode(text, { ecc: 'M', border: 0 });
  const unit = size / modules;
  const out: Segment[] = [];
  data.forEach((row, r) => {
    // Runs of dark modules in a row as one rectangle each, so the outline stays small.
    let start = -1;
    for (let c = 0; c <= row.length; c++) {
      if (row[c] && start < 0) start = c;
      if (!row[c] && start >= 0) {
        out.push(...rectSegments(x + start * unit, y + r * unit, (c - start) * unit, unit));
        start = -1;
      }
    }
  });
  return out;
}

/** The address as it reads under a QR code: no scheme, no trailing slash. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.replace(/\/$/, '')}`;
  } catch {
    return url;
  }
}

/** Measures and sets words in the deck's faces, keeping each face once it is loaded. */
function typesetter(faces: FaceLoader) {
  const loaded = new Map<string, Face>();
  const face = async (key: FaceKey) => {
    const name = `${key.font}-${String(key.weight)}-${key.style}`;
    let f = loaded.get(name);
    if (!f) {
      f = await faces(key);
      loaded.set(name, f);
    }
    return f;
  };
  return {
    face,
    /** Cuts a line to fit `width`, at the last whole word that fits, else mid-word. */
    fit(f: Face, text: string, size: number, tracking: number, width: number): string {
      if (measureText(f, text, { size, tracking }) <= width) return text;
      const words = text.split(' ');
      while (words.length > 1) {
        words.pop();
        const cut = `${words.join(' ').replace(/[,.;:·-]+$/, '')}…`;
        if (measureText(f, cut, { size, tracking }) <= width) return cut;
      }
      const chars = [...text];
      while (chars.length > 1) {
        chars.pop();
        const cut = `${chars.join('').trimEnd()}…`;
        if (measureText(f, cut, { size, tracking }) <= width) return cut;
      }
      return '…';
    },
    /** Words into lines of at most `width`. */
    wrap(f: Face, text: string, size: number, width: number): string[] {
      const lines: string[] = [];
      let line = '';
      for (const word of text.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && measureText(f, next, { size }) > width) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      if (line) lines.push(line);
      return lines;
    },
  };
}

type Faces = {
  label: FaceKey;
  body: FaceKey;
  title: FaceKey;
  date: FaceKey;
  number: FaceKey;
};

function themeFaces(theme: PrintTheme): Faces {
  const italic = theme.headline === 'serif-italic' && hasItalic(theme.display);
  return {
    label: nearestFace(theme.body, 500, 'normal'),
    body: nearestFace(theme.body, 400, 'normal'),
    title:
      theme.headline === 'sans'
        ? nearestFace(theme.body, 300, 'normal')
        : nearestFace(theme.display, 500, italic ? 'italic' : 'normal'),
    date: nearestFace(theme.display, 400, 'normal'),
    number: nearestFace(theme.display, 500, 'normal'),
  };
}

const upper = (s: string) => s.toLocaleUpperCase('en');

/** The theme's gradient, as a moment without photographs shows it. */
const glowItem = (
  theme: PrintTheme,
  box: { x: number; y: number; w: number; h: number },
): PageItem => ({
  kind: 'gradient',
  ...box,
  from: { x: 0.3, y: 0 },
  to: { x: 0.7, y: 1 },
  stops: [
    { at: 0, color: theme.glow[0] },
    { at: 0.55, color: theme.glow[1] },
    { at: 1, color: theme.glow[2] },
  ],
});

/** Lays out the pages of a print. */
export async function layoutPrint(spec: PrintSpec, faces: FaceLoader): Promise<Page[]> {
  const t = typesetter(faces);
  const paper = PAPER[spec.size];
  const k = paper.width / PAPER.a4.width;
  const theme = spec.kind === 'advent' ? spec.theme : spec.moment.theme;
  const keys = themeFaces(theme);
  const colours = printColours(theme);
  const [labelFace, bodyFace, titleFace, dateFace, numberFace] = await Promise.all(
    [keys.label, keys.body, keys.title, keys.date, keys.number].map((key) => t.face(key)),
  );
  const words = (
    f: Face,
    text: string,
    size: number,
    x: number,
    y: number,
    color: string,
    tracking = 0,
  ): PageItem => ({
    kind: 'fill',
    segments: textOutline(f as Face, text, { size, tracking }, x, y),
    color,
  });
  const width = (f: Face, text: string, size: number, tracking = 0) =>
    measureText(f, text, { size, tracking });

  if (spec.kind === 'poster') {
    const m = spec.moment;
    const items: PageItem[] = [];
    const box = posterPhotoBox(spec.size);
    if (spec.photo && !m.covered) items.push({ kind: 'image', ...box, jpeg: spec.photo });
    else {
      items.push(glowItem(theme, box));
      if (m.covered) {
        // The cover's doors: a seam down the middle in the theme's accent.
        const sx = box.x + box.w / 2;
        items.push({
          kind: 'fill',
          segments: rectSegments(sx - 0.75 * k, box.y, 1.5 * k, box.h),
          color: theme.accent,
        });
      }
    }
    const m2 = MARGIN * k;
    const qr = 80 * k;
    const textWidth = paper.width - 2 * m2;
    const besideQr = textWidth - qr - 24 * k;
    let y = box.y + box.h + 40 * k;
    const labelSize = 9 * k;
    items.push(
      words(
        labelFace as Face,
        t.fit(labelFace as Face, upper(m.label), labelSize, 0.28, textWidth),
        labelSize,
        m2,
        y,
        colours.soft,
        0.28,
      ),
    );
    let size = 24 * k;
    let lines: string[] = [];
    for (const s of [44, 38, 32, 28, 24].map((v) => v * k)) {
      size = s;
      lines = t.wrap(titleFace as Face, m.title, s, textWidth);
      if (lines.length <= 2 && lines.every((l) => width(titleFace as Face, l, s) <= textWidth))
        break;
    }
    if (lines.length > 2) lines = [lines[0] ?? '', lines.slice(1).join(' ')];
    lines = lines.map((l) => t.fit(titleFace as Face, l, size, 0, textWidth));
    for (const line of lines) {
      y += size * 1.08;
      items.push(words(titleFace as Face, line, size, m2, y, colours.text));
    }
    y += 16 * k;
    items.push({
      kind: 'fill',
      segments: rectSegments(m2, y, 36 * k, 1.5 * k),
      color: colours.accent,
    });
    y += 30 * k;
    const dateSize = 17 * k;
    items.push(
      words(
        dateFace as Face,
        t.fit(dateFace as Face, m.date, dateSize, 0, besideQr),
        dateSize,
        m2,
        y,
        colours.text,
      ),
    );
    if (m.days) {
      y += 20 * k;
      const daysSize = 10 * k;
      items.push(
        words(
          bodyFace as Face,
          t.fit(bodyFace as Face, m.days, daysSize, 0, besideQr),
          daysSize,
          m2,
          y,
          colours.soft,
        ),
      );
    }
    const bottom = paper.height - m2;
    const qrX = paper.width - m2 - qr;
    const qrY = bottom - qr - 14 * k;
    items.push({ kind: 'fill', segments: qrSegments(m.url, qrX, qrY, qr), color: colours.text });
    const scan = 'SCAN FOR THE COUNTDOWN';
    const scanSize = 6 * k;
    items.push(
      words(
        labelFace as Face,
        scan,
        scanSize,
        qrX + (qr - width(labelFace as Face, scan, scanSize, 0.18)) / 2,
        bottom,
        colours.soft,
        0.18,
      ),
    );
    const urlSize = 8 * k;
    items.push(
      words(
        bodyFace as Face,
        t.fit(bodyFace as Face, shortUrl(m.url), urlSize, 0, besideQr),
        urlSize,
        m2,
        bottom,
        colours.soft,
      ),
    );
    return [{ ...paper, items }];
  }

  if (spec.kind === 'cards') {
    const m = spec.moment;
    const items: PageItem[] = [];
    const cols = 2;
    const rows = 4;
    const cw = paper.width / cols;
    const ch = paper.height / rows;
    const pad = 22 * k;
    const qr = 60 * k;
    // Lines to cut along, through the whole sheet.
    const cut = (segments: Segment[]) =>
      items.push({ kind: 'stroke', segments, color: colours.cut, width: 0.5, dash: [3, 3] });
    for (let c = 1; c < cols; c++) {
      cut([
        { op: 'M', x: c * cw, y: 0 },
        { op: 'L', x: c * cw, y: paper.height },
      ]);
    }
    for (let r = 1; r < rows; r++) {
      cut([
        { op: 'M', x: 0, y: r * ch },
        { op: 'L', x: paper.width, y: r * ch },
      ]);
    }
    const inner = cw - 2 * pad;
    const labelSize = 7 * k;
    const label = t.fit(labelFace as Face, upper(m.label), labelSize, 0.28, inner);
    let size = 16 * k;
    let lines: string[] = [];
    for (const s of [24, 21, 18, 16].map((v) => v * k)) {
      size = s;
      lines = t.wrap(titleFace as Face, m.title, s, inner);
      if (lines.length <= 2 && lines.every((l) => width(titleFace as Face, l, s) <= inner)) break;
    }
    if (lines.length > 2) lines = [lines[0] ?? '', lines.slice(1).join(' ')];
    lines = lines.map((l) => t.fit(titleFace as Face, l, size, 0, inner));
    const dateSize = 10 * k;
    const date = t.fit(dateFace as Face, m.date, dateSize, 0, inner);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw + pad;
        const top = r * ch + pad;
        let y = top + labelSize;
        items.push(words(labelFace as Face, label, labelSize, x, y, colours.soft, 0.28));
        y += 6 * k;
        for (const line of lines) {
          y += size * 1.05;
          items.push(words(titleFace as Face, line, size, x, y, colours.text));
        }
        y += dateSize * 1.8;
        items.push(words(dateFace as Face, date, dateSize, x, y, colours.text));
        const bottom = (r + 1) * ch - pad;
        const qrX = (c + 1) * cw - pad - qr;
        items.push({
          kind: 'fill',
          segments: qrSegments(m.url, qrX, bottom - qr, qr),
          color: colours.text,
        });
        // A line for a guest's name.
        items.push({
          kind: 'stroke',
          segments: [
            { op: 'M', x, y: bottom - 2 * k },
            { op: 'L', x: qrX - 14 * k, y: bottom - 2 * k },
          ],
          color: colours.soft,
          width: 0.6 * k,
        });
      }
    }
    return [{ ...paper, items }];
  }

  // Advent doors: 24 to a page, each with its day and a QR code to its moment, nothing else.
  const pages: Page[] = [];
  const perPage = 24;
  const cols = 4;
  const rows = 6;
  const m2 = MARGIN * k;
  const gap = 10 * k;
  const head = 70 * k;
  const doorW = (paper.width - 2 * m2 - (cols - 1) * gap) / cols;
  const doorH = (paper.height - 2 * m2 - head - (rows - 1) * gap) / rows;
  const qr = Math.min(doorW, doorH) * 0.44;
  const numberSize = 28 * k;
  const labelSize = 9 * k;
  const label = t.fit(labelFace as Face, upper(spec.label), labelSize, 0.28, paper.width - 2 * m2);
  const title = 'Open a door each day';
  const titleSize = 26 * k;
  for (let first = 0; first < Math.max(1, spec.doors.length); first += perPage) {
    const items: PageItem[] = [];
    items.push(
      words(
        labelFace as Face,
        label,
        labelSize,
        (paper.width - width(labelFace as Face, label, labelSize, 0.28)) / 2,
        m2 + labelSize,
        colours.soft,
        0.28,
      ),
      words(
        titleFace as Face,
        title,
        titleSize,
        (paper.width - width(titleFace as Face, title, titleSize)) / 2,
        m2 + labelSize + 12 * k + titleSize,
        colours.text,
      ),
    );
    spec.doors.slice(first, first + perPage).forEach((door, i) => {
      const x = m2 + (i % cols) * (doorW + gap);
      const y = m2 + head + Math.floor(i / cols) * (doorH + gap);
      items.push(
        {
          kind: 'stroke',
          segments: roundRectSegments(x, y, doorW, doorH, 6 * k),
          color: colours.accent,
          width: 1.2 * k,
        },
        words(
          numberFace as Face,
          door.day,
          numberSize,
          x + 10 * k,
          y + 10 * k + numberSize * 0.8,
          colours.text,
        ),
        {
          kind: 'fill',
          segments: qrSegments(door.url, x + doorW - qr - 8 * k, y + doorH - qr - 8 * k, qr),
          color: colours.text,
        },
      );
    });
    pages.push({ ...paper, items });
  }
  return pages;
}

const bytesBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

/** One page as SVG on white paper, for the preview in the management app. */
export function pageSvg(page: Page): string {
  const defs: string[] = [];
  const shapes: string[] = [];
  page.items.forEach((item, i) => {
    if (item.kind === 'fill') {
      shapes.push(`<path d="${segmentsPath(item.segments)}" fill="${item.color}"/>`);
    } else if (item.kind === 'stroke') {
      const dash = item.dash?.length ? ` stroke-dasharray="${item.dash.join(' ')}"` : '';
      shapes.push(
        `<path d="${segmentsPath(item.segments)}" fill="none" stroke="${item.color}" stroke-width="${String(item.width)}"${dash}/>`,
      );
    } else if (item.kind === 'gradient') {
      const stops = item.stops
        .map((s) => `<stop offset="${String(s.at)}" stop-color="${s.color}"/>`)
        .join('');
      defs.push(
        `<linearGradient id="g${String(i)}" x1="${String(item.from.x)}" y1="${String(item.from.y)}" x2="${String(item.to.x)}" y2="${String(item.to.y)}">${stops}</linearGradient>`,
      );
      shapes.push(
        `<rect x="${String(item.x)}" y="${String(item.y)}" width="${String(item.w)}" height="${String(item.h)}" fill="url(#g${String(i)})"/>`,
      );
    } else {
      shapes.push(
        `<image x="${String(item.x)}" y="${String(item.y)}" width="${String(item.w)}" height="${String(item.h)}" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${bytesBase64(item.jpeg)}"/>`,
      );
    }
  });
  const w = String(page.width);
  const h = String(page.height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs.join('')}</defs><rect width="${w}" height="${h}" fill="${WHITE}"/>${shapes.join('')}</svg>`;
}
