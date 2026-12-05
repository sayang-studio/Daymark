// Dates as visitors read them, in the event's own zone. English (en-GB order: 14 February 2027).

const LOCALE = 'en-GB';
const DAY = 86_400_000;

type Part = Intl.DateTimeFormatPartTypes;

function parts(instant: number, timeZone: string, options: Intl.DateTimeFormatOptions) {
  const found = new Map<Part, string>();
  for (const p of new Intl.DateTimeFormat(LOCALE, { timeZone, ...options }).formatToParts(
    instant,
  )) {
    found.set(p.type, p.value);
  }
  return (type: Part) => found.get(type) ?? '';
}

/** `Sunday 14 February 2027 · 09:40 CET` */
export function formatWhen(instant: number, timeZone: string): string {
  const p = parts(instant, timeZone, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  });
  return `${p('weekday')} ${p('day')} ${p('month')} ${p('year')} · ${p('hour')}:${p('minute')} ${p('timeZoneName')}`;
}

/** `Fri 20 Nov 2026` */
export function formatDate(instant: number, timeZone: string): string {
  const p = parts(instant, timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${p('weekday')} ${p('day')} ${p('month')} ${p('year')}`;
}

/** `20 Nov` */
export function formatDay(instant: number, timeZone: string): string {
  const p = parts(instant, timeZone, { day: 'numeric', month: 'short' });
  return `${p('day')} ${p('month')}`;
}

/** How long ago a moment arrived: `Arrived today`, `Arrived yesterday`, `Arrived 13 days ago`. */
export function arrivedAgo(instant: number, now: number): string {
  const days = Math.max(0, Math.floor((now - instant) / DAY));
  if (days === 0) return 'Arrived today';
  if (days === 1) return 'Arrived yesterday';
  return `Arrived ${String(days)} days ago`;
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The small countdown to a programme's next item (M34): `in 2 h 05 min`, `in 25 min`. */
export function inShort(instant: number, now: number): string {
  const minutes = Math.ceil((instant - now) / 60_000);
  if (minutes <= 1) return 'in a minute';
  if (minutes < 60) return `in ${String(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `in ${String(h)} h` : `in ${String(h)} h ${pad2(m)} min`;
}

const SMALL = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
/** Twelve and under in words, the rest in digits: `six`, `13`. */
const spell = (n: number): string => SMALL[n] ?? String(n);
const plural = (n: number, one: string, many: string, single: string) =>
  n === 1 ? single : `${spell(n)} ${many}`;

/**
 * The time left as a phrase, rounder the further away it is: `In three years`, `In five months`,
 * `In six weeks`, `In nine days`, `In a day`, `In four hours`, `In a minute`, `Now`.
 */
export function inWords(totalSeconds: number): string {
  if (totalSeconds <= 0) return 'Now';
  const minutes = Math.ceil(totalSeconds / 60);
  const hours = Math.floor(totalSeconds / 3600);
  const days = Math.floor(totalSeconds / 86_400);
  let phrase: string;
  if (days >= 548) phrase = plural(Math.round(days / 365.25), 'year', 'years', 'a year');
  else if (days >= 320) phrase = 'a year';
  else if (days >= 60) phrase = plural(Math.round(days / 30.44), 'month', 'months', 'a month');
  else if (days >= 14) phrase = plural(Math.round(days / 7), 'week', 'weeks', 'a week');
  else if (days >= 1) phrase = plural(days, 'day', 'days', 'a day');
  else if (hours >= 1) phrase = plural(hours, 'hour', 'hours', 'an hour');
  else phrase = plural(minutes, 'minute', 'minutes', 'a minute');
  return `In ${phrase}`;
}

/**
 * How long ago a memory's day was (M26), quietly: `Yesterday`, `40 days ago`, `Three months ago`,
 * `A year ago`, `Two years ago`. `days` are calendar days in the moment's zone (`daysSince`).
 */
export function agoWords(days: number): string {
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 60) return `${String(days)} days ago`;
  const sentence = (phrase: string) => phrase.charAt(0).toUpperCase() + phrase.slice(1);
  if (days < 320) return sentence(`${spell(Math.round(days / 30.44))} months ago`);
  if (days < 548) return 'A year ago';
  return sentence(`${spell(Math.round(days / 365.25))} years ago`);
}
