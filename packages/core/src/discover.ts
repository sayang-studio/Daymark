// Decks search engines may find (M30): which decks lose `noindex` and sit in the sitemap, and
// what of a deck the sitemap and its structured data show. Built on the presented deck, so a
// covered moment (M25) is already reduced to its cover and is left out here altogether. Takes
// `now`, like all countdown math. No zod, so any bundle may import it.
import type { PresentedDeck, PresentedEvent, PresentedImage } from './deck';
import type { Deck, InstanceSettings } from './schema';
import { offsetAt } from './time';

/**
 * Whether search engines may find a deck: its owner chose so, the instance allows it, it isn't
 * archived (M26), no admin holds it after reports (M38), and anyone with the link may open it
 * (enabled, shared by link without a password). Its owner's account being disabled is the
 * caller's to check.
 */
export function isDiscoverable(
  deck: Pick<Deck, 'enabled' | 'access' | 'discoverable' | 'archived' | 'moderation'>,
  settings: Pick<InstanceSettings, 'discoverableDecks'>,
): boolean {
  return (
    settings.discoverableDecks &&
    deck.discoverable === true &&
    deck.archived === undefined &&
    deck.moderation === undefined &&
    deck.enabled &&
    deck.access === 'link'
  );
}

/** Whether an owner may let search engines find a deck: only one anyone with the link opens. */
export function canBeDiscoverable(deck: Pick<Deck, 'enabled' | 'access'>): boolean {
  return deck.enabled && deck.access === 'link';
}

/** One upcoming moment as the sitemap and structured data show it. */
export type IndexedMoment = {
  id: string;
  eyebrow: string;
  headline: string;
  instant: number;
  timeZone: string;
  image: PresentedImage | null;
};

/** What search engines are told of a deck: never anything of a covered moment. */
export type IndexedDeck = {
  name: string;
  /** The soonest moment still to come that isn't covered, or null. */
  next: IndexedMoment | null;
  /** Every moment still to come that isn't covered, soonest first. */
  upcoming: IndexedMoment[];
  /**
   * The next moment's first photograph, else one from any uncovered moment, else the deck's own
   * first (M44), else null.
   */
  image: PresentedImage | null;
};

const moment = (event: PresentedEvent): IndexedMoment => ({
  id: event.id,
  eyebrow: event.eyebrow,
  headline: event.headline,
  instant: event.instant,
  timeZone: event.timeZone,
  image: event.images[0] ?? null,
});

/** What search engines may be told of a presented deck at `now`. */
export function indexedDeck(deck: PresentedDeck, now: number): IndexedDeck {
  // A covered moment's time is its reveal's and its words a placeholder: none of it goes out.
  const open = deck.events.filter((event) => !event.covered);
  const upcoming = open
    .filter((event) => event.instant > now)
    .sort((a, b) => a.instant - b.instant)
    .map(moment);
  const next = upcoming[0] ?? null;
  const image =
    next?.image ??
    upcoming.find((m) => m.image)?.image ??
    open.find((e) => e.images.length > 0)?.images[0] ??
    // The deck's own photographs (M44) never carry anything of a covered moment.
    deck.backdrop?.images[0] ??
    null;
  return { name: deck.name, next, upcoming, image };
}

/** An instant as ISO 8601 with the zone's offset at that time: `2027-03-14T18:00:00+01:00`. */
export function zonedIso(instant: number, timeZone: string): string {
  const offset = offsetAt(instant, timeZone);
  const wall = new Date(Math.floor(instant / 1000) * 1000 + offset).toISOString().slice(0, 19);
  const minutes = Math.round(Math.abs(offset) / 60_000);
  const sign = offset < 0 ? '-' : '+';
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${wall}${sign}${hh}:${mm}`;
}
