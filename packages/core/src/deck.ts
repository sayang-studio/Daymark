import {
  DEFAULT_THEME,
  type Deck,
  type DeckEvent,
  type ImageSource,
  type InstanceSettings,
  type Route,
  type Theme,
  type ThemeOverride,
} from './schema';
import { openingIndex, zonedToInstant } from './time';

/** The instant an event counts down to, in epoch milliseconds. */
export function eventInstant(event: Pick<DeckEvent, 'localDateTime' | 'timeZone'>): number {
  return zonedToInstant(event.localDateTime, event.timeZone);
}

/**
 * The events a visitor sees, in the order they see them: hidden ones left out, and sorted by
 * their moment when the deck is chronological (ties keep the owner's order).
 */
export function displayOrder(deck: Pick<Deck, 'events' | 'order'>): DeckEvent[] {
  const visible = deck.events.filter((event) => event.visible);
  if (deck.order === 'manual') return visible;
  return visible
    .map((event, i) => ({ event, i, at: eventInstant(event) }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ event }) => event);
}

/** Lays theme choices over `DEFAULT_THEME`, later layers winning; unset fields fall through. */
export function resolveTheme(...layers: (ThemeOverride | undefined)[]): Theme {
  const theme: Theme = { ...DEFAULT_THEME };
  for (const layer of layers) {
    if (!layer) continue;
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
};

export type PresentedEvent = {
  id: string;
  instant: number;
  localDateTime: string;
  timeZone: string;
  eyebrow: string;
  headline: string;
  arrivalText: string;
  route: Route | null;
  images: PresentedImage[];
  theme: Theme;
};

/** What the presentation renders: only what a visitor may see, nothing about access. */
export type PresentedDeck = {
  name: string;
  description: string;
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

/**
 * The deck as a visitor sees it at `now`. Images from a source the admin has switched off are
 * left out, so turning off external URLs stops visitors' browsers from fetching them.
 */
export function presentDeck(deck: Deck, settings: InstanceSettings, now: number): PresentedDeck {
  const events = displayOrder(deck).map((event): PresentedEvent => ({
    id: event.id,
    instant: eventInstant(event),
    localDateTime: event.localDateTime,
    timeZone: event.timeZone,
    eyebrow: event.eyebrow ?? '',
    headline: event.headline,
    arrivalText: event.arrivalText ?? '',
    route: event.route ?? null,
    images: event.images
      .filter((image) => sourceAllowed(image.source, settings.imageSources))
      .map((image) => ({
        source: image.source,
        focus: image.focus ?? { x: 0.5, y: 0.5 },
        alt: image.alt ?? '',
      })),
    theme: resolveTheme(settings.defaultTheme, deck.theme, event.theme),
  }));
  return {
    name: deck.name,
    description: deck.description ?? '',
    events,
    opening: openingIndex(
      events.map((event) => event.instant),
      now,
    ),
  };
}
