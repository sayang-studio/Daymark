// The print kit (M37): a poster of one moment, place cards and an advent calendar's doors as a
// PDF the server draws itself, for a deck's owners and editors. Everything printed comes from the
// deck as visitors see it (`presentDeck`, never uncovered), so a surprise stays one on paper too.
import {
  deckPath,
  doorDay,
  momentPath,
  presentDeck,
  printDate,
  printDaysLeft,
  printOptions,
  revealedOn,
  revealInstant,
  themePreset,
  type Deck,
  type InstanceSettings,
  type PresentedEvent,
  type PresentedImage,
  type PrintOptions,
} from '@daymark/core';
import { getDeck, getSettings, type Db, type User } from '@daymark/db';
import {
  layoutPrint,
  pageSvg,
  pdfDocument,
  pickWidth,
  posterPhotoBox,
  variantKey,
  type FaceLoader,
  type ObjectStore,
  type PhotoCutter,
  type PrintMoment,
  type PrintSpec,
  type PrintTheme,
} from '@daymark/storage';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { requireRole } from './members';

type Env = { Variables: { user: User } };

/** How sharp a printed photograph is: enough for a photo on a home printer. */
const PRINT_DPI = 200;

/** What a print shows, and the stored photograph a poster is cut from. */
export type PrintInput = {
  spec: PrintSpec;
  photo: { key: string; focus: { x: number; y: number }; width: number; height: number } | null;
  /** The file's name, without `.pdf`. */
  name: string;
};

export class PrintRefused extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message);
  }
}

const slug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'deck';

function printTheme(event: PresentedEvent | null): PrintTheme {
  const fallback = themePreset('classic').tokens;
  const theme = event?.theme ?? null;
  return {
    ink: theme?.ink ?? fallback.ink,
    accent: theme?.accent ?? fallback.accent,
    display: theme?.display ?? fallback.display,
    body: theme?.body ?? fallback.body,
    headline: theme?.headline ?? fallback.headline,
    glow: themePreset(theme?.preset ?? 'classic').glow,
  };
}

/**
 * What goes on a print of `deck`, from what visitors may see at `now`: a covered moment is its
 * cover (“A surprise” and the day it opens), and the advent sheet shows only each door's day.
 */
export function printInput(
  deck: Deck,
  settings: InstanceSettings,
  options: PrintOptions,
  baseUrl: URL,
  now: number,
): PrintInput {
  const ref = deck.slug ?? deck.id;
  const url = (path: string) => new URL(path, baseUrl).href;
  const name = slug(deck.name);

  if (options.kind === 'advent') {
    const presented = presentDeck(deck, settings, now);
    // Only moments visitors can open get a door (hidden ones and those an after-the-day setting
    // leaves out don't).
    const shown = new Set(presented.events.map((e) => e.id));
    const doors = deck.events
      .filter((e) => shown.has(e.id) && e.reveal)
      .map((e) => ({ e, at: revealInstant(e) ?? 0 }))
      .sort((a, b) => a.at - b.at)
      .map(({ e, at }) => ({
        day: doorDay(at, e.reveal?.timeZone ?? 'UTC'),
        url: url(momentPath(ref, e.id)),
      }));
    if (!doors.length) {
      throw new PrintRefused(400, 'Advent doors need moments kept as a surprise until a date');
    }
    return {
      spec: {
        kind: 'advent',
        size: options.size,
        label: presented.name,
        theme: printTheme(presented.events[presented.opening] ?? null),
        doors,
      },
      photo: null,
      name: `${name}-advent`,
    };
  }

  const presented = presentDeck(deck, settings, now);
  const event = options.moment
    ? (presented.events.find((e) => e.id === options.moment) ?? null)
    : (presented.events[presented.opening] ?? null);
  if (options.moment && !event) throw new PrintRefused(404, 'Not found');
  if (!event && options.kind === 'poster') {
    throw new PrintRefused(400, 'Add a moment to print a poster');
  }
  const covered = !!event?.covered;
  const moment: PrintMoment = {
    label: presented.name,
    title: event ? event.headline : presented.name,
    date: !event
      ? ''
      : covered
        ? revealedOn(event.instant, event.timeZone, now)
        : printDate(event.instant, event.timeZone),
    days:
      event && options.days && !covered ? printDaysLeft(event.instant, event.timeZone, now) : null,
    theme: printTheme(event),
    url: url(options.kind === 'poster' && event ? momentPath(ref, event.id) : deckPath(ref)),
    covered,
  };

  if (options.kind === 'cards') {
    return {
      spec: { kind: 'cards', size: options.size, moment },
      photo: null,
      name: `${name}-cards`,
    };
  }
  // Only uploads and library pictures: an external picture would make the server fetch any
  // address an owner typed (as for preview cards).
  // A moment without one prints the deck's own photograph (M44), as the deck shows it.
  const stored = (images: readonly PresentedImage[] | undefined) =>
    images?.find((i) => i.source.kind !== 'url');
  const image = covered
    ? undefined
    : (stored(event?.images) ??
      (event?.images.length ? undefined : stored(presented.backdrop?.images)));
  const source = image?.source;
  const box = posterPhotoBox(options.size);
  const width = Math.min(2048, Math.round((box.w / 72) * PRINT_DPI));
  const height = Math.round((width * box.h) / box.w);
  return {
    spec: { kind: 'poster', size: options.size, moment, photo: null },
    photo:
      image && source && source.kind !== 'url'
        ? { key: variantKey(source.key, pickWidth(width)), focus: image.focus, width, height }
        : null,
    name: `${name}-poster`,
  };
}

export function printApi({
  db,
  baseUrl,
  now,
  store,
  faces,
  cutPhoto,
}: {
  db: Db;
  baseUrl: URL;
  now: () => number;
  store: ObjectStore | null;
  faces: FaceLoader | null;
  cutPhoto: PhotoCutter | null;
}) {
  const api = new Hono<Env>();

  const pages = async (deckId: string, user: User, query: Record<string, string | undefined>) => {
    if (!faces) throw new HTTPException(503, { message: 'Printing isn’t set up on this server' });
    const deck = getDeck(db, user.id, deckId);
    if (!deck) throw new HTTPException(404, { message: 'Not found' });
    const t = now();
    let input: PrintInput;
    try {
      input = printInput(deck, getSettings(db), printOptions(query), baseUrl, t);
    } catch (err) {
      if (err instanceof PrintRefused)
        throw new HTTPException(err.status, { message: err.message });
      throw err;
    }
    let spec = input.spec;
    if (spec.kind === 'poster' && input.photo && store && cutPhoto) {
      const { key, focus, width, height } = input.photo;
      // A photograph that is gone or can't be read prints as the theme's gradient.
      const photo = await store
        .get(key)
        .then((found) => (found ? cutPhoto(found.body, focus, width, height) : null))
        .catch(() => null);
      spec = { ...spec, photo };
    }
    return { pages: await layoutPrint(spec, faces), name: input.name, title: deck.name };
  };

  // Members who may edit print; a viewer gets 403 and anyone else 404, as for every deck route.
  api.get('/decks/:deck/print.pdf', async (c) => {
    requireRole(db, c, 'editor');
    const {
      pages: drawn,
      name,
      title,
    } = await pages(c.req.param('deck'), c.get('user'), c.req.query());
    const body = await pdfDocument(drawn, title);
    return c.body(body as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${name}.pdf"`,
      'Cache-Control': 'private, no-store',
    });
  });

  // The first page, for the preview beside the choices.
  api.get('/decks/:deck/print.svg', async (c) => {
    requireRole(db, c, 'editor');
    const { pages: drawn } = await pages(c.req.param('deck'), c.get('user'), c.req.query());
    const first = drawn[0];
    if (!first) throw new HTTPException(404, { message: 'Not found' });
    return c.body(pageSvg(first), 200, {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      // The preview is an image; nothing in it should run.
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    });
  });

  return api;
}
