// Discoverable decks (M30): which decks the gallery at `/explore`, the sitemap and search engines
// may show, and what of a deck they show. Built on the presented deck, so a covered moment (M25)
// is already reduced to its cover and is left out here altogether. Takes `now`, like all
// countdown math. No zod, so any bundle may import it.
import type { PresentedDeck, PresentedEvent, PresentedImage } from './deck';
import type { Deck, InstanceSettings } from './schema';
import { offsetAt } from './time';

/**
 * Whether visitors may find a deck: its owner made it discoverable, the instance allows that, an
 * admin hasn't hidden it from the gallery, it isn't archived (M26), and anyone with the link may
 * open it (enabled, shared by link without a password). Its owner's account being disabled is the
 * caller's to check.
 */
export function isDiscoverable(
  deck: Pick<Deck, 'enabled' | 'access' | 'discoverable' | 'galleryHidden' | 'archived'>,
  settings: Pick<InstanceSettings, 'discoverableDecks'>,
): boolean {
  return (
    settings.discoverableDecks &&
    deck.discoverable === true &&
    deck.galleryHidden !== true &&
    deck.archived === undefined &&
    deck.enabled &&
    deck.access === 'link'
  );
}

/** Whether an owner may switch “Discoverable” on: only a deck anyone with the link may open. */
export function canBeDiscoverable(deck: Pick<Deck, 'enabled' | 'access'>): boolean {
  return deck.enabled && deck.access === 'link';
}

/** One upcoming moment as the gallery and structured data show it. */
export type GalleryMoment = {
  id: string;
  eyebrow: string;
  headline: string;
  instant: number;
  timeZone: string;
  image: PresentedImage | null;
};

/** A discoverable deck in the gallery: never anything of a covered moment. */
export type GalleryEntry = {
  name: string;
  description: string;
  /** The soonest moment still to come that isn't covered, or null. */
  next: GalleryMoment | null;
  /** Every moment still to come that isn't covered, soonest first. */
  upcoming: GalleryMoment[];
  /** The next moment's first photograph, else one from any uncovered moment, else null. */
  image: PresentedImage | null;
};

const moment = (event: PresentedEvent): GalleryMoment => ({
  id: event.id,
  eyebrow: event.eyebrow,
  headline: event.headline,
  instant: event.instant,
  timeZone: event.timeZone,
  image: event.images[0] ?? null,
});

/** What the gallery shows of a presented deck at `now`. */
export function galleryEntry(deck: PresentedDeck, now: number): GalleryEntry {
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
    null;
  return { name: deck.name, description: deck.description, next, upcoming, image };
}

/** Soonest next moment first; decks with nothing to come last, by name. */
export function compareGallery(a: GalleryEntry, b: GalleryEntry): number {
  if (a.next && b.next) return a.next.instant - b.next.instant || a.name.localeCompare(b.name);
  if (a.next) return -1;
  if (b.next) return 1;
  return a.name.localeCompare(b.name);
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
