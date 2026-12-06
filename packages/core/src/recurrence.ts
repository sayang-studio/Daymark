// Moments that come back every year or month. Free of zod, so the presentation's browser code can
// roll a moment over to its next time without the schemas.

import { zonedToInstant, type LocalDateTime } from './time';

/**
 * How a moment repeats: every year or every month from its `localDateTime`, the first time. Days
 * a month lacks fall on its last day (29 February on the 28th, the 31st on the 30th). `startYear`
 * counts the years for `{years}` in a yearly moment's text, as in “Ana turns {years}”.
 */
export type Repeat = { every: 'year' | 'month'; startYear?: number | undefined };

/** The time of a moment that a visitor sees at some `now`. */
export type Occurrence = {
  localDateTime: LocalDateTime;
  /** The instant it counts down to, in epoch milliseconds. */
  instant: number;
  /** For a repeating moment, when its arrival day ends and it moves on; null otherwise. */
  until: number | null;
  /** Years since `startYear` at this time, or null without one (or before it). */
  years: number | null;
};

/** The token a yearly moment's text can hold for the number of years since its start year. */
export const YEARS_TOKEN = '{years}';

type Parts = { y: number; mo: number; d: number; rest: string };

function parse(local: LocalDateTime): Parts {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T.*)$/.exec(local);
  if (!m) throw new RangeError(`Not a local date and time: “${local}”`);
  return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), rest: m[4] ?? '' };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
const dayAfter = (y: number, mo: number, d: number) => {
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  return `${pad(next.getUTCFullYear(), 4)}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
};

/** The `k`th time of a repeating moment, 0 being its `localDateTime`. */
export function nthTime(local: LocalDateTime, every: Repeat['every'], k: number): LocalDateTime {
  const p = parse(local);
  const months = p.y * 12 + (p.mo - 1) + (every === 'year' ? 12 * k : k);
  const y = Math.floor(months / 12);
  const mo = (months % 12) + 1;
  return `${pad(y, 4)}-${pad(mo)}-${pad(Math.min(p.d, daysIn(y, mo)))}${p.rest}`;
}

/**
 * The time of a moment a visitor sees at `now`. A moment that doesn't repeat has one time. A
 * repeating one shows each time until the end of that day in its zone (its arrival day), then
 * the next; before its first time, it counts to the first.
 */
export function occurrence(
  event: { localDateTime: LocalDateTime; timeZone: string; repeat?: Repeat | undefined },
  now: number,
): Occurrence {
  const { localDateTime, timeZone, repeat } = event;
  if (!repeat) {
    return {
      localDateTime,
      instant: zonedToInstant(localDateTime, timeZone),
      until: null,
      years: null,
    };
  }
  const first = parse(localDateTime);
  // Start a little before now's month (in UTC, which is within a day of any zone) and step on.
  const nowDate = new Date(now);
  const monthsAway =
    (nowDate.getUTCFullYear() - first.y) * 12 + (nowDate.getUTCMonth() + 1 - first.mo) - 1;
  let k = Math.max(0, repeat.every === 'year' ? Math.floor(monthsAway / 12) : monthsAway);
  for (;;) {
    const local = nthTime(localDateTime, repeat.every, k);
    const p = parse(local);
    const until = zonedToInstant(`${dayAfter(p.y, p.mo, p.d)}T00:00`, timeZone);
    if (until > now) {
      // A start year after this time counts nothing, so `{years}` stays as typed.
      const since =
        repeat.every === 'year' && repeat.startYear !== undefined ? p.y - repeat.startYear : -1;
      const years = since >= 0 ? since : null;
      return { localDateTime: local, instant: zonedToInstant(local, timeZone), until, years };
    }
    k++;
  }
}

/** Puts the number of years into `{years}`; text without a count keeps the token as typed. */
export function fillYears(text: string, years: number | null): string {
  return years === null || years < 0 ? text : text.split(YEARS_TOKEN).join(String(years));
}

/**
 * Why a moment's start year can't be saved, or `null` when it can (M16, M46): a year to count
 * from may not come after the moment's own first year. Only writes check it; a stored deck or an
 * older export with one keeps importing.
 */
export function startYearProblem(event: {
  localDateTime: string;
  repeat?: { startYear?: number | undefined } | null | undefined;
}): string | null {
  const start = event.repeat?.startYear;
  if (start === undefined) return null;
  return start > Number(event.localDateTime.slice(0, 4))
    ? 'Use a start year no later than the moment’s date, such as 1996'
    : null;
}
