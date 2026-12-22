// What the dashboard and editor say about a deck and its moments. Pure: `now` comes in.
import {
  daysUntil as calendarDaysUntil,
  displayOrder,
  fillYears,
  occurrence,
  revealInstant,
  type Deck,
  type DeckEvent,
} from '@daymark/core';
import { formatDay } from '@daymark/presentation';

const DAY = 86_400_000;

export type Chip = { label: string; tone: '' | 'public' | 'lock' | 'off' };

/**
 * The moment a deck counts down to next, or `null` when every moment has arrived. A repeating
 * moment counts with its next time; `headline` has its years filled in.
 */
export function nextMoment(
  deck: Deck,
  now: number,
): { event: DeckEvent; at: number; headline: string } | null {
  let best: { event: DeckEvent; at: number; headline: string } | null = null;
  for (const event of displayOrder(deck, now)) {
    const { instant: at, years } = occurrence(event, now);
    if (at > now && (!best || at < best.at)) {
      best = { event, at, headline: fillYears(event.headline, years) };
    }
  }
  return best;
}

/** Calendar days until `at` in the moment's zone, as the card and the deck count them. */
export function daysUntil(at: number, timeZone: string, now: number): number {
  return Math.max(0, calendarDaysUntil(at, timeZone, now));
}

export function inDays(at: number, timeZone: string, now: number): string {
  const days = daysUntil(at, timeZone, now);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${String(days)} days`;
}

/** `4 moments · 1 arrived`, `3 moments · next 12 Jun`, `5 moments · all arrived`. */
export function deckMeta(deck: Deck, now: number): string {
  // Every visible moment, also those a deck hides from visitors once their day is over (M26).
  const shown = deck.events.filter((e) => e.visible);
  const count = `${String(shown.length)} ${shown.length === 1 ? 'moment' : 'moments'}`;
  if (shown.length === 0) return 'No moments yet';
  const arrived = shown.filter((e) => occurrence(e, now).instant <= now).length;
  if (arrived === shown.length) return `${count} · all arrived`;
  if (arrived > 0) return `${count} · ${String(arrived)} arrived`;
  const next = nextMoment(deck, now);
  return next ? `${count} · next ${formatDay(next.at, next.event.timeZone)}` : count;
}

/** Who can open the deck, as the dashboard's chips say it. */
export function deckChips(deck: Deck): Chip[] {
  const chips: Chip[] = [];
  if (!deck.enabled) chips.push({ label: 'Disabled', tone: 'off' });
  if (deck.access === 'private') chips.push({ label: 'Private', tone: '' });
  if (deck.access === 'link') chips.push({ label: 'Public link', tone: 'public' });
  if (deck.access === 'password') {
    chips.push({ label: 'Public link', tone: 'public' }, { label: 'Password', tone: 'lock' });
  }
  if (!deck.showOnDashboard) chips.push({ label: 'Hidden', tone: '' });
  if (deck.archived && !deck.archived.link) chips.push({ label: 'Link closed', tone: 'off' });
  return chips;
}

const EVERY = { year: 'every year', month: 'every month' } as const;

/**
 * The line under a moment in the editor's list; a repeating one says how often, and a surprise
 * (M25) until when it stays covered.
 */
export function momentStatus(event: DeckEvent, now: number): string {
  if (!event.visible) return 'Hidden from the deck';
  const reveal = revealInstant(event);
  if (event.reveal && reveal !== null && now < reveal) {
    return `Covered until ${formatDay(reveal, event.reveal.timeZone)} · ${plainStatus(event, now)}`;
  }
  return plainStatus(event, now);
}

function plainStatus(event: DeckEvent, now: number): string {
  const at = occurrence(event, now).instant;
  const every = event.repeat ? ` · ${EVERY[event.repeat.every]}` : '';
  const day = formatDay(at, event.timeZone);
  if (at <= now) {
    const ago = Math.max(0, -calendarDaysUntil(at, event.timeZone, now));
    const arrived =
      ago === 0 ? 'Arrived today' : `Arrived ${String(ago)} ${ago === 1 ? 'day' : 'days'} ago`;
    return `${event.memory ? 'A memory · ' : ''}${arrived}${every}`;
  }
  const days = daysUntil(at, event.timeZone, now);
  const when = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${String(days)} days`;
  return `${when} · ${day}${every}`;
}

/** The address a deck is presented at. */
export function deckPath(deck: Pick<Deck, 'id' | 'slug'>): string {
  return `/d/${deck.slug ?? deck.id}`;
}

/** Splits `YYYY-MM-DDTHH:mm` for the date and time inputs, and joins them again. */
export function splitLocal(local: string): { date: string; time: string } {
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

export function joinLocal(date: string, time: string): string {
  return `${date}T${time || '00:00'}`;
}

/** A sensible default for a new moment: noon, thirty days on, in the browser's own calendar. */
export function defaultLocal(now: number): string {
  const d = new Date(now + 30 * DAY);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T12:00`;
}

/** A short name for a zone: `Copenhagen`, `Kuala Lumpur`. */
export function placeOf(timeZone: string): string {
  return (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ');
}

/** Every time zone the browser knows, for a zone picker. */
export const ZONES: readonly string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
})();

/** The browser's own time zone. */
export const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What to say of an export that Daymark can't take in again, by which of its limits it passes. */
export function tooLargeToImport(deck: string, limit: string): string {
  const most = limit === 'photos' ? '400 photographs' : '100 MB';
  return `${deck} is exported with everything in it, but it is too large to import again: Daymark takes at most ${most} in one file. To move it to another Daymark, split the deck in two first.`;
}
