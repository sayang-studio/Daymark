// What is next in a deck, and which moments arrived in a stretch of time (M29): for the API's
// `/api/v1/next`, the e-ink endpoints and webhooks. Takes `now`, like all countdown math.
import { fillYears, occurrence } from './recurrence';
import type { Deck, DeckEvent } from './schema';

/** One time of a moment, with the owner's words for that time (`{years}` filled in). */
export type MomentTime = {
  id: string;
  eyebrow: string;
  headline: string;
  /** Epoch milliseconds. */
  instant: number;
  localDateTime: string;
  timeZone: string;
};

const at = (event: DeckEvent, time: ReturnType<typeof occurrence>): MomentTime => ({
  id: event.id,
  eyebrow: fillYears(event.eyebrow ?? '', time.years),
  headline: fillYears(event.headline, time.years),
  instant: time.instant,
  localDateTime: time.localDateTime,
  timeZone: event.timeZone,
});

/** The first time of a moment after `after`, or `null` when it happens once and is past. */
function timeAfter(event: DeckEvent, after: number): MomentTime | null {
  let time = occurrence(event, after);
  // On its arrival day a repeating moment still shows that day's time; the next one follows.
  if (time.instant <= after && time.until !== null) time = occurrence(event, time.until);
  return time.instant > after ? at(event, time) : null;
}

/**
 * The deck's next moment after `now` among those visitors see, or `null` when none is still to
 * come. Two at the same time: the one first in the owner's order.
 */
export function nextMoment(deck: Pick<Deck, 'events'>, now: number): MomentTime | null {
  let best: MomentTime | null = null;
  for (const event of deck.events) {
    if (!event.visible) continue;
    const time = timeAfter(event, now);
    if (time && (!best || time.instant < best.instant)) best = time;
  }
  return best;
}

/** The visible moments whose time came after `from` and by `to`, in the order they arrived. */
export function arrivedBetween(deck: Pick<Deck, 'events'>, from: number, to: number): MomentTime[] {
  return deck.events
    .flatMap((event) => {
      if (!event.visible) return [];
      const time = timeAfter(event, from);
      return time && time.instant <= to ? [time] : [];
    })
    .sort((a, b) => a.instant - b.instant);
}
