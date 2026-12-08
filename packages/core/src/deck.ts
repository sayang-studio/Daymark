// A deck's order, theme and the visitor snapshot the presentation renders.
import { themePreset } from './themes';
import { DEFAULT_THEME } from './theme-default';
import type {
  Deck,
  DeckEvent,
  Image,
  ImageCredit,
  Video,
  ImageSource,
  InstanceSettings,
  Route,
  Theme,
  ThemeOverride,
} from './schema';
import { fillYears, occurrence, YEARS_TOKEN, type Repeat } from './recurrence';
import { COVERED_HEADLINE, revealInstant } from './reveal';
import { openingIndex } from './time';
import { afterDayShow, daysSince, isPast } from './after';
import { eventProgramme, PROGRAMME_FROM, programmeState } from './programme';

/**
 * The instant an event counts down to at `now`, in epoch milliseconds: its moment, or for a
 * repeating one the time it shows then (today's on its arrival day, else the next).
 */
export function eventInstant(
  event: Pick<DeckEvent, 'localDateTime' | 'timeZone' | 'repeat'>,
  now: number,
): number {
  return occurrence(event, now).instant;
}

/** Sorts events by the time each shows at `now`; ties keep the given order. */
export function byTime<T extends Pick<DeckEvent, 'localDateTime' | 'timeZone' | 'repeat'>>(
  events: readonly T[],
  now: number,
): T[] {
  return events
    .map((event, i) => ({ event, i, at: eventInstant(event, now) }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ event }) => event);
}

/**
 * The events a visitor sees at `now`, in the order they see them: hidden ones left out, and
 * sorted by the time each shows when the deck is chronological (ties keep the owner's order).
 * Moments whose day is over follow the deck's `afterDay` (M26): left out for `hide`; otherwise a
 * chronological deck shows them after the upcoming ones, newest first, and a manual deck keeps
 * them where its owner put them.
 */
export function displayOrder(
  deck: Pick<Deck, 'events' | 'order' | 'afterDay'>,
  now: number,
): DeckEvent[] {
  const mode = deck.afterDay ?? 'keep';
  const visible = deck.events.filter(
    (event) => event.visible && afterDayShow(event, mode, now) !== 'hidden',
  );
  if (deck.order === 'manual') return visible;
  const past = visible.filter((event) => isPast(event, now));
  // Newest first by time, ties still in the owner's order.
  const pastNewestFirst = past
    .map((event, i) => ({ event, i, at: eventInstant(event, now) }))
    .sort((x, y) => y.at - x.at || x.i - y.i)
    .map(({ event }) => event);
  return [
    ...byTime(
      visible.filter((event) => !isPast(event, now)),
      now,
    ),
    ...pastNewestFirst,
  ];
}

/**
 * Lays theme choices over `DEFAULT_THEME`, later layers winning; unset fields fall through. A
 * layer that picks a theme first puts that theme's whole look in place, so a deck's own colours
 * don't leak into a moment that chose another theme; its other fields then apply on top.
 */
export function resolveTheme(...layers: (ThemeOverride | undefined)[]): Theme {
  const theme: Theme = { ...DEFAULT_THEME };
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.preset) Object.assign(theme, themePreset(layer.preset).tokens);
    for (const key of Object.keys(layer) as (keyof Theme)[]) {
      const value = layer[key];
      if (value !== undefined) (theme as Record<keyof Theme, unknown>)[key] = value;
    }
  }
  return theme;
}

export type PresentedImage = {
  source: ImageSource;
  focus: { x: number; y: number };
  alt: string;
  /** The photographer, for a photograph from Unsplash or Pexels (M29). */
  credit: ImageCredit | null;
  /** The clip this image is the poster of (M27), for an upload; null for a still. */
  video: Video | null;
};

/** A moment shown as a memory (M26), its arrival words replaced by how long ago it was. */
export type PresentedMemory = {
  /** Calendar days since the moment's day, in its zone: 40 for “40 days ago”. */
  days: number;
  note: string;
  /** How many photographs from the day it shows; they lead `images`. */
  photos: number;
};

/**
 * A moment's programme on the day it shows (M34). The browser works out “now” and “next” from the
 * instants; `from` and each item's `time` let it lay the items on a repeating moment's next day.
 */
export type PresentedProgramme = {
  from: string;
  /** When the programme takes the countdown's place, and when the day is over. */
  start: number;
  end: number;
  items: {
    id: string;
    time: string;
    instant: number;
    title: string;
    place: string;
    text: string;
  }[];
};

export type PresentedEvent = {
  id: string;
  /** The time shown: the moment, or a repeating moment's time at `now`. */
  instant: number;
  localDateTime: string;
  timeZone: string;
  /** For a repeating moment, when its arrival day ends and the next time takes over. */
  until: number | null;
  /** How the moment repeats, from its first time; null when it happens once. */
  repeat: (Repeat & { first: string }) | null;
  /** Years since the start year at this time, already filled into the text below. */
  years: number | null;
  /** The owner's words with `{years}` still in, when they hold it and a count fills it. */
  template: { eyebrow: string; headline: string; arrivalText: string } | null;
  eyebrow: string;
  headline: string;
  arrivalText: string;
  route: Route | null;
  images: PresentedImage[];
  theme: Theme;
  /** Set when the moment shows as a memory; null while it counts down or has just arrived. */
  memory: PresentedMemory | null;
  /** Its day is over (M26): the deck shows its photographs quieter. Never for a repeating one. */
  past: boolean;
  /**
   * Still covered (M25): the time above is the reveal's, the words are a placeholder, and the
   * moment's own words, pictures, route and time are left out.
   */
  covered: boolean;
  /** When a moment that was covered opened, so the browser plays the reveal once; else null. */
  revealedAt: number | null;
  /** The day's programme (M34); null without one, and for a covered moment or a memory. */
  programme: PresentedProgramme | null;
};

/**
 * The deck's own photographs (M44): one slideshow behind every moment without photographs of its
 * own, in the deck's look (its pace, cross-fade and Ken Burns). Never anything of a moment.
 */
export type PresentedBackdrop = {
  images: PresentedImage[];
  theme: Theme;
};

/** What the presentation renders: only what a visitor may see, nothing about access. */
export type PresentedDeck = {
  name: string;
  description: string;
  /** The deck's photographs (M44); null when it has none a visitor may see. */
  backdrop: PresentedBackdrop | null;
  events: PresentedEvent[];
  /** The index in `events` the deck opens on, -1 when it has none. */
  opening: number;
};

const sourceAllowed = (source: ImageSource, allowed: InstanceSettings['imageSources']) =>
  source.kind === 'upload'
    ? allowed.uploads
    : source.kind === 'library'
      ? allowed.library
      : allowed.urls;

/** Images as visitors see them: only from sources the admin allows, every detail filled in. */
function presentImages(
  list: readonly Image[],
  allowed: InstanceSettings['imageSources'],
): PresentedImage[] {
  return list
    .filter((image) => sourceAllowed(image.source, allowed))
    .map((image) => ({
      source: image.source,
      focus: image.focus ?? { x: 0.5, y: 0.5 },
      alt: image.alt ?? '',
      credit: image.credit ?? null,
      video: (image.source.kind === 'upload' && image.video) || null,
    }));
}

/**
 * The deck as a visitor sees it at `now`. Images from a source the admin has switched off are
 * left out, so turning off external URLs stops visitors' browsers from fetching them. A moment
 * still covered (M25) carries nothing of its own but its theme, and counts down to its reveal;
 * `uncover` shows it anyway, for the editor's preview only.
 */
export function presentDeck(
  deck: Deck,
  settings: InstanceSettings,
  now: number,
  { uncover = false }: { uncover?: boolean } = {},
): PresentedDeck {
  const mode = deck.afterDay ?? 'keep';
  const shown = deck.events
    .filter((event) => event.visible)
    .map((event): { event: PresentedEvent; past: boolean } | null => {
      const theme = resolveTheme(settings.defaultTheme, deck.theme, event.theme);
      const reveal = revealInstant(event);
      // A covered moment is only a cover, whatever its own day: no memory, note or album (M26).
      if (event.reveal && reveal !== null && now < reveal && !uncover) {
        return {
          past: false,
          event: {
            id: event.id,
            instant: reveal,
            localDateTime: event.reveal.localDateTime,
            timeZone: event.reveal.timeZone,
            until: null,
            repeat: null,
            years: null,
            template: null,
            eyebrow: '',
            headline: COVERED_HEADLINE,
            arrivalText: '',
            route: null,
            images: [],
            theme,
            memory: null,
            past: false,
            covered: true,
            revealedAt: null,
            programme: null,
          },
        };
      }
      const show = afterDayShow(event, mode, now);
      if (show === 'hidden') return null;
      const asMemory = show === 'memory';
      const album = event.memory?.images ?? [];
      const at = occurrence(event, now);
      const words = {
        eyebrow: event.eyebrow ?? '',
        headline: event.headline,
        arrivalText: event.arrivalText ?? '',
      };
      const day = asMemory ? null : eventProgramme(event, now);
      const counts = at.years !== null && Object.values(words).some((w) => w.includes(YEARS_TOKEN));
      const past = isPast(event, now);
      return {
        past,
        event: {
          id: event.id,
          instant: at.instant,
          localDateTime: at.localDateTime,
          timeZone: event.timeZone,
          until: at.until,
          repeat: event.repeat ? { ...event.repeat, first: event.localDateTime } : null,
          years: at.years,
          template: counts ? words : null,
          eyebrow: fillYears(words.eyebrow, at.years),
          headline: fillYears(words.headline, at.years),
          arrivalText: fillYears(words.arrivalText, at.years),
          route: event.route ?? null,
          // A memory's photographs from the day lead; without any, the moment's own still show.
          images: presentImages(
            asMemory && album.length > 0 ? album : event.images,
            settings.imageSources,
          ),
          theme,
          memory: asMemory
            ? {
                days: daysSince(event, now),
                note: event.memory?.note ?? '',
                photos: album.filter((image) => sourceAllowed(image.source, settings.imageSources))
                  .length,
              }
            : null,
          past,
          covered: false,
          revealedAt: reveal !== null && reveal <= now ? reveal : null,
          programme: day && {
            from: event.programme?.from ?? PROGRAMME_FROM,
            start: day.start,
            end: day.end,
            items: day.items.map((item) => ({
              id: item.id,
              time: item.time,
              instant: item.instant,
              title: item.title,
              place: item.place ?? '',
              text: item.text ?? '',
            })),
          },
        },
      };
    })
    .filter((entry) => entry !== null);
  // A covered moment sorts by its reveal, so its place gives away nothing of its own time; past
  // moments (M26) come after the upcoming ones, newest first, so the one just gone sits nearest.
  const events = (
    deck.order === 'manual'
      ? shown
      : shown
          .map((entry, i) => ({ ...entry, i }))
          .sort(
            (a, b) =>
              Number(a.past) - Number(b.past) ||
              (a.past ? b.event.instant - a.event.instant : a.event.instant - b.event.instant) ||
              a.i - b.i,
          )
  ).map(({ event }) => event);
  // A moment on its day (M34) is where everyone wants to be, even once its own time has passed.
  const onDay = events.findIndex((e) => e.programme && programmeState(e.programme, now).on);
  const backdrop = presentImages(deck.images ?? [], settings.imageSources);
  return {
    name: deck.name,
    description: deck.description ?? '',
    backdrop:
      backdrop.length > 0
        ? { images: backdrop, theme: resolveTheme(settings.defaultTheme, deck.theme) }
        : null,
    events,
    opening:
      onDay >= 0
        ? onDay
        : openingIndex(
            events.map((event) => event.instant),
            now,
          ),
  };
}
