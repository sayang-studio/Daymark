// The print kit (M37): what can be printed, the address the management app asks for it at, and
// the words a printed moment carries. Paper doesn't count down, so a print says the date; the
// days left are added only when asked, and then say which day they were counted on. No zod here,
// so the management app may import it.
import { daysUntil, longDate } from './share';

export const PRINT_KINDS = ['poster', 'cards', 'advent'] as const;
export type PrintKind = (typeof PRINT_KINDS)[number];

export const PAPER_SIZES = ['a4', 'a3'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export type PrintOptions = {
  kind: PrintKind;
  size: PaperSize;
  /** The poster's moment; null for the deck's opening moment. */
  moment: string | null;
  /** Add the days left, as of the day it is printed. */
  days: boolean;
};

export const DEFAULT_PRINT: PrintOptions = {
  kind: 'poster',
  size: 'a4',
  moment: null,
  days: false,
};

/** Reads print options from a query; anything unknown falls back to the default. */
export function printOptions(query: Record<string, string | undefined>): PrintOptions {
  const pick = <T extends string>(list: readonly T[], value: string | undefined, fallback: T) =>
    list.find((v) => v === value) ?? fallback;
  return {
    kind: pick(PRINT_KINDS, query.kind, DEFAULT_PRINT.kind),
    size: pick(PAPER_SIZES, query.size, DEFAULT_PRINT.size),
    moment: query.moment || null,
    days: query.days === '1',
  };
}

/** Where the management app gets a print: the PDF, or its first page as SVG for the preview. */
export function printPath(deckId: string, options: PrintOptions, format: 'pdf' | 'svg'): string {
  const query = new URLSearchParams({ kind: options.kind, size: options.size });
  if (options.moment && options.kind === 'poster') query.set('moment', options.moment);
  if (options.days && options.kind === 'poster') query.set('days', '1');
  return `/api/decks/${encodeURIComponent(deckId)}/print.${format}?${query.toString()}`;
}

/** `Friday 12 February 2027 · 14:05` in the moment's zone; the time is left out at midnight. */
export function printDate(instant: number, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
    .format(instant)
    .replace(',', '');
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
  return time === '00:00' ? day : `${day} · ${time}`;
}

/**
 * The days left as a print says them: `68 days to go, as of 6 December 2026`. Null once the day
 * has passed, as a memory has no days left to print.
 */
export function printDaysLeft(instant: number, timeZone: string, now: number): string | null {
  const days = daysUntil(instant, timeZone, now);
  if (days < 0) return null;
  const words = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${String(days)} days to go`;
  return `${words}, as of ${longDate(now, timeZone)}`;
}

/** The day of the month a door shows on the advent sheet, in the reveal's zone. */
export function doorDay(instant: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric' }).format(instant);
}
