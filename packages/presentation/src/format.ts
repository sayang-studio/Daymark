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
