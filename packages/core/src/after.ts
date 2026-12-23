// What happens after a moment's day: when it is over, and what a deck does with it.
import type { AfterDay, Deck, DeckEvent } from './schema';
import { daysUntil, nextDayStart } from './share';
import { isCovered } from './reveal';
import { zonedToInstant } from './time';

// After the day (M26): when a moment's day is over, what a deck does with it, and how long ago it
// was. Every function takes `now`, so the server, the browser and tests agree.

type When = Pick<DeckEvent, 'localDateTime' | 'timeZone' | 'repeat'>;

/**
 * When a moment's day is over: the midnight after it in its own zone. A repeating moment's day is
 * never over (it comes round again), so it has none.
 */
export function dayOver(event: When): number | null {
  if (event.repeat) return null;
  return nextDayStart(event.timeZone, zonedToInstant(event.localDateTime, event.timeZone));
}

/** Whether a moment's day is over at `now`: from then on it may become a memory. */
export function isPast(event: When, now: number): boolean {
  const over = dayOver(event);
  return over !== null && now >= over;
}

/** Whether a moment happening once has arrived at `now`; a repeating one never has for good. */
export function hasArrived(event: When, now: number): boolean {
  return !event.repeat && zonedToInstant(event.localDateTime, event.timeZone) <= now;
}

/**
 * Whether a deck may be archived at `now`: it has moments and every one has arrived. Repeating
 * moments keep a deck going.
 */
export function canArchive(deck: Pick<Deck, 'events'>, now: number): boolean {
  return deck.events.length > 0 && deck.events.every((event) => hasArrived(event, now));
}

/** Whole calendar days in the moment's zone from its day to `now`'s: 40 for “40 days ago”. */
export function daysSince(
  event: Pick<DeckEvent, 'localDateTime' | 'timeZone'>,
  now: number,
): number {
  return -daysUntil(zonedToInstant(event.localDateTime, event.timeZone), event.timeZone, now);
}

/**
 * How a moment shows to visitors at `now`: as it is, as a memory, or not at all. A moment still
 * covered (M25) is only ever its cover, never a memory, so nothing of its day gets out.
 */
export function afterDayShow(
  event: When & Pick<DeckEvent, 'memory' | 'reveal'>,
  mode: AfterDay,
  now: number,
): 'moment' | 'memory' | 'hidden' {
  if (!isPast(event, now) || isCovered(event, now)) return 'moment';
  if (mode === 'hide') return 'hidden';
  return mode === 'memories' || event.memory ? 'memory' : 'moment';
}

/** The calendar year a moment falls in, in its own zone. */
export function momentYear(event: Pick<DeckEvent, 'localDateTime'>): number {
  return Number(event.localDateTime.slice(0, 4));
}

/**
 * Whether a deck opens for visitors at all: enabled, and not archived with its link closed (M26).
 * Its access (link or password) decides the rest; members always reach it.
 */
export function opensToVisitors(deck: Pick<Deck, 'enabled' | 'archived'>): boolean {
  return deck.enabled && (deck.archived?.link ?? true);
}

/** How many moments a deck holds at most. */
export const MAX_EVENTS = 100;

/**
 * The memories a year in review can be made of, oldest first: every moment in `decks` that
 * visitors see as one at `now`. The same moment in two decks (a copied deck, or a review made
 * before) counts once, from the first of them.
 */
export function memoriesOf<E extends DeckEvent>(
  decks: readonly { events: readonly E[]; afterDay?: AfterDay | undefined }[],
  now: number,
): E[] {
  const found = new Map<string, E>();
  for (const deck of decks) {
    for (const event of deck.events) {
      if (!event.visible || afterDayShow(event, deck.afterDay ?? 'keep', now) !== 'memory')
        continue;
      const same = JSON.stringify([event.localDateTime, event.timeZone, event.headline]);
      if (!found.has(same)) found.set(same, event);
    }
  }
  return [...found.values()].sort((a, b) => a.localDateTime.localeCompare(b.localDateTime));
}

/** The years with memories, newest first, and how many a review of each would hold. */
export function memoryYears(
  decks: Parameters<typeof memoriesOf>[0],
  now: number,
): { year: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const event of memoriesOf(decks, now)) {
    const year = momentYear(event);
    counts.set(year, Math.min(MAX_EVENTS, (counts.get(year) ?? 0) + 1));
  }
  return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}
