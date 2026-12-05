// What is next in a deck, and what happened in a stretch of time (M29): for the API's
// `/api/v1/next`, the e-ink endpoints and webhooks. Takes `now`, like all countdown math.
// A moment still covered (M25) shows only its reveal, under a placeholder headline.
import { fillYears, occurrence } from './recurrence';
import { COVERED_HEADLINE, revealInstant, type Reveal } from './reveal';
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
  /** Still covered (M25): the time is its reveal's and the words are a placeholder. */
  covered: boolean;
};

const at = (event: DeckEvent, time: ReturnType<typeof occurrence>): MomentTime => ({
  id: event.id,
  eyebrow: fillYears(event.eyebrow ?? '', time.years),
  headline: fillYears(event.headline, time.years),
  instant: time.instant,
  localDateTime: time.localDateTime,
  timeZone: event.timeZone,
  covered: false,
});

/** A covered moment as anything outside the editor may show it: its reveal, nothing of its own. */
const coveredAt = (id: string, reveal: Reveal, instant: number): MomentTime => ({
  id,
  eyebrow: '',
  headline: COVERED_HEADLINE,
  instant,
  localDateTime: reveal.localDateTime,
  timeZone: reveal.timeZone,
  covered: true,
});

/** The first time of a moment after `after`, or `null` when it happens once and is past. */
function timeAfter(event: DeckEvent, after: number): MomentTime | null {
  let time = occurrence(event, after);
  // On its arrival day a repeating moment still shows that day's time; the next one follows.
  if (time.instant <= after && time.until !== null) time = occurrence(event, time.until);
  return time.instant > after ? at(event, time) : null;
}

/** The words of a moment's time as seen at `seenAt`: covered until its reveal. */
function seen(event: DeckEvent, time: MomentTime, seenAt: number): MomentTime {
  const reveal = revealInstant(event);
  return event.reveal && reveal !== null && seenAt < reveal
    ? coveredAt(event.id, event.reveal, reveal)
    : time;
}

/**
 * The deck's next moment after `now` among those visitors see, or `null` when none is still to
 * come. A covered moment counts down to its reveal, as visitors see it. Two at the same time:
 * the one first in the owner's order.
 */
export function nextMoment(deck: Pick<Deck, 'events'>, now: number): MomentTime | null {
  let best: MomentTime | null = null;
  for (const event of deck.events) {
    if (!event.visible) continue;
    const reveal = revealInstant(event);
    let time: MomentTime | null;
    if (event.reveal && reveal !== null && now < reveal)
      time = coveredAt(event.id, event.reveal, reveal);
    else time = timeAfter(event, now);
    if (time && (!best || time.instant < best.instant)) best = time;
  }
  return best;
}

/** Something a webhook tells about (M29): a moment's time came, or a covered moment opened. */
export type Happening = {
  type: 'moment.arrived' | 'moment.revealed';
  /** When it happened, epoch milliseconds. */
  at: number;
  moment: MomentTime;
};

/**
 * What happened after `from` and by `to`, in order: moments that arrived (covered ones under
 * their placeholder) and covered moments that opened before their time came. A moment that
 * opens as it arrives only arrives.
 */
export function happenedBetween(deck: Pick<Deck, 'events'>, from: number, to: number): Happening[] {
  return deck.events
    .flatMap((event): Happening[] => {
      if (!event.visible) return [];
      const found: Happening[] = [];
      const time = timeAfter(event, from);
      if (time && time.instant <= to) {
        found.push({
          type: 'moment.arrived',
          at: time.instant,
          moment: seen(event, time, time.instant),
        });
      }
      const reveal = revealInstant(event);
      if (reveal !== null && reveal > from && reveal <= to) {
        const shown = timeAfter(event, reveal);
        // Its own time is still to come, so the reveal is news of its own.
        if (shown) found.push({ type: 'moment.revealed', at: reveal, moment: shown });
      }
      return found;
    })
    .sort((a, b) => a.at - b.at);
}

/** The visible moments whose time came after `from` and by `to`, in the order they arrived. */
export function arrivedBetween(deck: Pick<Deck, 'events'>, from: number, to: number): MomentTime[] {
  return happenedBetween(deck, from, to)
    .filter((h) => h.type === 'moment.arrived')
    .map((h) => h.moment);
}

/** The next time after `now` that something in the deck happens: an arrival or a reveal. */
export function nextHappeningAt(deck: Pick<Deck, 'events'>, now: number): number | null {
  let soonest: number | null = null;
  for (const event of deck.events) {
    if (!event.visible) continue;
    const candidates = [timeAfter(event, now)?.instant ?? null, revealInstant(event)];
    for (const t of candidates) {
      if (t !== null && t > now && (soonest === null || t < soonest)) soonest = t;
    }
  }
  return soonest;
}
