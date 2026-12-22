// What the import dialog (M39) decides before it asks the server: what a file is, how this
// browser writes dates, which moments start ticked and how a moment's time reads in the list.
import {
  fillYears,
  occurrence,
  zonedToInstant,
  type ImportCandidate,
  type ImportKind,
} from '@daymark/core';

/** A deck holds at most this many moments (the server's limit). */
export const DECK_ROOM = 100;
/** The largest file read: the server's limit on import text. */
export const MAX_FILE_BYTES = 2_000_000;

/** What a chosen file is by its name: a calendar, birthdays, contacts or a Daymark deck. */
export function fileKind(name: string): ImportKind | 'deck' | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === 'ics' || ext === 'ical' || ext === 'ifb') return 'ics';
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return 'csv';
  if (ext === 'vcf' || ext === 'vcard') return 'vcf';
  if (ext === 'zip') return 'deck';
  return null;
}

/** Whether people here write the day before the month (14/3), going by the browser's locale. */
export function dayFirst(locale?: string): boolean {
  const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric' }).formatToParts(
    new Date(2000, 10, 22),
  );
  return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
}

/** A sensible name for a new deck of these moments. */
export function deckNameFor(kind: ImportKind, fileName: string | null): string {
  if (kind !== 'ics') return 'Birthdays';
  const base = fileName
    ?.replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return base ? base.slice(0, 80) : 'From my calendar';
}

/** The moments ticked at first: those still to come that the deck doesn't already hold. */
export function startTicked(candidates: readonly ImportCandidate[]): Set<string> {
  return new Set(candidates.filter((c) => !c.past && !c.duplicate).map((c) => c.key));
}

/** The headline as visitors will read it next, with an age filled in. */
export function shownHeadline(c: ImportCandidate, now: number): string {
  return fillYears(c.headline, occurrence({ ...c, repeat: c.repeat ?? undefined }, now).years);
}

/** “Fri 14 May 2027, 09:15”, or without the time for a whole day; a repeating one by its next time. */
export function shownTime(c: ImportCandidate, now: number, locale?: string): string {
  const next = c.repeat
    ? occurrence({ ...c, repeat: c.repeat }, now).localDateTime
    : c.localDateTime;
  const wholeDay = !c.timed && next.slice(11, 16) === '00:00';
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(wholeDay ? {} : { hour: '2-digit', minute: '2-digit' }),
    timeZone: c.timeZone,
  }).format(zonedToInstant(next, c.timeZone));
}
