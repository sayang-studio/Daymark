// The day itself (M34): a moment's programme, the items of its day (a time, a title, a place, a
// line of text) in the moment's own zone. From a chosen time on that day until the day is over,
// a deck shows the programme instead of the countdown. Free of zod, so the presentation's browser
// code can work out “now” and “next” itself; every function takes `now`.
import { occurrence, type Repeat } from './recurrence';
import { zonedToInstant, type LocalDateTime } from './time';

/** One item of a moment's programme; `time` is a wall-clock `HH:mm` on the moment's day. */
export type ProgrammeItem = {
  id: string;
  time: string;
  title: string;
  place?: string | undefined;
  text?: string | undefined;
  /** People who chose to be reminded on the day (M24) also hear of this item beforehand. */
  remind?: boolean | undefined;
};

/** A moment's programme: its items, shown from `from` (the start of the day when left out). */
export type Programme = { from?: string | undefined; items: ProgrammeItem[] };

/** An item on one day, with the instant it starts at. */
export type DayItem = ProgrammeItem & { localDateTime: LocalDateTime; instant: number };

/** A programme laid on one day: when it starts showing, when the day is over, and its items. */
export type ProgrammeDay = {
  /** The moment's calendar date, `YYYY-MM-DD`, in its zone. */
  date: string;
  start: number;
  /** The midnight after the day, in the moment's zone. */
  end: number;
  /** In time order; items at the same time keep the owner's order. */
  items: DayItem[];
};

/** Where a programme stands at some `now`: the item happening, the one after it. */
export type ProgrammeState = {
  /** Between the programme's start and the end of the day. */
  on: boolean;
  /** The item that started last, or -1 before the first. */
  current: number;
  /** The first item still to start, or -1 after the last. */
  next: number;
};

/** The time the programme shows from unless the owner picks another. */
export const PROGRAMME_FROM = '00:00';
/** The most items a programme holds. */
export const MAX_PROGRAMME = 30;
/** How long before an item people who asked are reminded of it (M24). */
export const ITEM_REMINDER_MINUTES = 15;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** The calendar date after a `YYYY-MM-DD` date. */
export function dateAfter(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + 1));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * A programme on the day `date` in `timeZone`. A time a daylight saving jump skips moves forward
 * by the jump, as `zonedToInstant` does everywhere else.
 */
export function programmeDay(date: string, timeZone: string, programme: Programme): ProgrammeDay {
  const items = programme.items
    .map((item, i) => {
      const localDateTime = `${date}T${item.time}`;
      return {
        item: { ...item, localDateTime, instant: zonedToInstant(localDateTime, timeZone) },
        i,
      };
    })
    .sort((a, b) => a.item.instant - b.item.instant || a.i - b.i)
    .map(({ item }) => item);
  return {
    date,
    start: zonedToInstant(`${date}T${programme.from ?? PROGRAMME_FROM}`, timeZone),
    end: zonedToInstant(`${dateAfter(date)}T00:00`, timeZone),
    items,
  };
}

type WithProgramme = {
  localDateTime: LocalDateTime;
  timeZone: string;
  repeat?: Repeat | undefined;
  programme?: Programme | undefined;
};

/**
 * A moment's programme on the day it shows at `now` (a repeating moment's day comes round each
 * time), or null for a moment without items.
 */
export function eventProgramme(event: WithProgramme, now: number): ProgrammeDay | null {
  if (!event.programme || event.programme.items.length === 0) return null;
  const date = occurrence(event, now).localDateTime.slice(0, 10);
  return programmeDay(date, event.timeZone, event.programme);
}

/** Where a programme stands at `now`. */
export function programmeState(
  day: { start: number; end: number; items: readonly { instant: number }[] },
  now: number,
): ProgrammeState {
  let current = -1;
  let next = -1;
  day.items.forEach((item, i) => {
    if (item.instant <= now) current = i;
    else if (next === -1) next = i;
  });
  const state: ProgrammeState = {
    on: day.items.length > 0 && now >= day.start && now < day.end,
    current,
    next,
  };
  return state;
}

/** Whether a moment shows its programme at `now` instead of its countdown. */
export function isOnTheDay(event: WithProgramme, now: number): boolean {
  const day = eventProgramme(event, now);
  return day !== null && programmeState(day, now).on;
}
