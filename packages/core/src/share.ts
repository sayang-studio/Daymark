// Shared addresses and the words a shared link carries (M15): where a deck, one of its moments
// and their preview cards live, and how a moment says when it is (“Fado night, in 42 days”).
// No zod, so the management app and the server read the same paths.

const DAY = 86_400_000;

/** Where a deck lives: `/d/<short link or id>`. */
export const deckPath = (ref: string): string => `/d/${encodeURIComponent(ref)}`;

/**
 * Where one moment of a deck lives: the deck opened on it, or, `alone`, that moment by itself.
 * The moment is named by its event id, which never changes while the moment exists.
 */
export const momentPath = (ref: string, eventId: string, alone = false): string =>
  `${deckPath(ref)}/${encodeURIComponent(eventId)}${alone ? '?alone' : ''}`;

/**
 * A deck for a TV or a tablet on the wall (M36): full screen, no controls, moving on by itself.
 * Access is the deck's own; the query only changes how the page looks and behaves.
 */
export const kioskPath = (ref: string): string => `${deckPath(ref)}?kiosk`;

/** What a kiosk asks every few minutes to learn whether the deck changed (M36). */
export const kioskVersionPath = (ref: string): string => `${deckPath(ref)}/kiosk.json`;

/** How long a kiosk shows each moment, in seconds (M36): the choices, and the default. */
export const KIOSK_INTERVALS = [15, 30, 60, 300, 900] as const;
export const KIOSK_DEFAULT = 60;

/** The preview image (`og:image`) of a deck, or of one of its moments. */
export const cardPath = (ref: string, eventId?: string | null): string =>
  eventId
    ? `${deckPath(ref)}/${encodeURIComponent(eventId)}/card.jpg`
    : `${deckPath(ref)}/card.jpg`;

/** The calendar date of an instant in a zone, as a UTC day number. */
const dates = new Map<string, Intl.DateTimeFormat>();
function dayNumber(instant: number, timeZone: string): number {
  let f = dates.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    dates.set(timeZone, f);
  }
  const parts: Record<string, number> = {};
  for (const p of f.formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return Date.UTC(parts.year ?? 1970, (parts.month ?? 1) - 1, parts.day ?? 1) / DAY;
}

/**
 * Calendar days from `now` to `instant`, counted in the moment's zone: 0 on its day, 1 the day
 * before, negative once that day is over. Daylight saving changes don't move it.
 */
export function daysUntil(instant: number, timeZone: string, now: number): number {
  return dayNumber(instant, timeZone) - dayNumber(now, timeZone);
}

/** `14 March 2027`, in the moment's zone. */
export function longDate(instant: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(instant);
}

/** When a moment is, as a link preview says it: `In 42 days`, `Tomorrow`, `Today`, or its date once past. */
export function whenWords(instant: number, timeZone: string, now: number): string {
  const days = daysUntil(instant, timeZone, now);
  if (days < 0) return longDate(instant, timeZone);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${String(days)} days`;
}

/** A shared moment's title: `Fado night, in 42 days`. */
export function momentTitle(
  event: { headline: string; instant: number; timeZone: string },
  now: number,
): string {
  const when = whenWords(event.instant, event.timeZone, now);
  const joined = /^\d/.test(when) ? `on ${when}` : when.charAt(0).toLowerCase() + when.slice(1);
  return `${event.headline}, ${joined}`;
}

/**
 * When `whenWords` next changes: the next midnight in the moment's zone after `now`. Caches of a
 * preview keep it until then.
 */
export function nextDayStart(timeZone: string, now: number): number {
  // Zones change their date on a quarter hour; a day is at most 25 hours long.
  const today = dayNumber(now, timeZone);
  const QUARTER = 900_000;
  let t = Math.floor(now / QUARTER) * QUARTER + QUARTER;
  while (dayNumber(t, timeZone) === today) t += QUARTER;
  return t;
}

/** The sizes an embedded countdown comes in (M14), with the iframe's width and height. */
export const EMBED_SIZES = {
  card: { name: 'Card', width: 400, height: 300 },
  banner: { name: 'Banner', width: 728, height: 120 },
  square: { name: 'Square', width: 320, height: 320 },
} as const;

export type EmbedSize = keyof typeof EMBED_SIZES;
export type EmbedStyle = 'dark' | 'light';
export type EmbedOptions = { size: EmbedSize; style: EmbedStyle };

export const DEFAULT_EMBED: EmbedOptions = { size: 'card', style: 'dark' };

/** An embed's size and style from its query; anything unknown falls back to the default. */
export function embedOptions(size: string | undefined, style: string | undefined): EmbedOptions {
  return {
    size: size !== undefined && Object.hasOwn(EMBED_SIZES, size) ? (size as EmbedSize) : 'card',
    style: style === 'light' ? 'light' : 'dark',
  };
}

/** Where one moment's embeddable countdown lives: `/e/<deck>/<moment id>?size=…&style=…`. */
export const embedPath = (
  ref: string,
  eventId: string,
  { size, style }: EmbedOptions = DEFAULT_EMBED,
): string =>
  `/e/${encodeURIComponent(ref)}/${encodeURIComponent(eventId)}?size=${size}&style=${style}`;
