// Moments as iCalendar (RFC 5545) and as links that add them to Google Calendar or Outlook.com.
// Pure: every function takes `now` where it needs one.

import type { PresentedEvent } from './deck';
import { occurrence, YEARS_TOKEN, type Repeat } from './recurrence';
import { offsetAt, zonedToInstant, type LocalDateTime } from './time';

/** One moment as a calendar sees it. */
export type CalendarEvent = {
  /** Stable across downloads and feed refreshes, so a calendar updates it instead of adding twice. */
  uid: string;
  title: string;
  description: string;
  /** The deck it comes from. */
  url: string;
  /** The first time, for a repeating moment the one its rule counts from. */
  localDateTime: LocalDateTime;
  timeZone: string;
  repeat: Repeat | null;
  /** Where it happens: a programme item's place (M34). */
  location?: string;
  /** Has a time even at midnight: a programme item is never a whole day. */
  timed?: boolean;
};

/** Whether a calendar shows the event as a whole day. */
const wholeDay = (event: Pick<CalendarEvent, 'localDateTime' | 'timed'>) =>
  !event.timed && isAllDay(event.localDateTime);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function parts(local: LocalDateTime) {
  const m = LOCAL.exec(local);
  if (!m) throw new RangeError(`Not a local date and time: “${local}”`);
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { y, mo, d, h, mi, s };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A wall-clock time held in a UTC `Date`, as `YYYYMMDDTHHMMSS` (or `YYYYMMDD`). */
function stamp(wall: number, dateOnly = false): string {
  const d = new Date(wall);
  const date = `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  if (dateOnly) return date;
  return `${date}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

const wallOf = (local: LocalDateTime) => {
  const p = parts(local);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
};

/** A moment at midnight is about a day (a birthday, New Year), so calendars show it all day. */
export function isAllDay(local: LocalDateTime): boolean {
  const p = parts(local);
  return p.h === 0 && p.mi === 0 && p.s === 0;
}

/**
 * The text of a repeating moment without `{years}`: one calendar entry stands for every year, so
 * no single count fits it. “Ana turns {years}” becomes “Ana turns”.
 */
export function withoutYears(text: string): string {
  return (
    text
      .split(YEARS_TOKEN)
      .join('')
      // Gaps shrink first, so the next step looks at one space at a time however long the text is.
      .replace(/\s{2,}/g, ' ')
      .replace(/\s([,.!?;:])/g, '$1')
      .trim()
  );
}

/**
 * M16's repeat rule as an `RRULE` value. A day some months lack falls on their last day, as
 * Daymark does: `BYMONTHDAY=28,…,<day>;BYSETPOS=-1` takes the latest of those days each month.
 */
export function rrule(local: LocalDateTime, repeat: Repeat): string {
  const { mo, d } = parts(local);
  if (repeat.every === 'year') {
    // Every month but February has its days every year.
    return mo === 2 && d === 29
      ? 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'
      : 'FREQ=YEARLY';
  }
  if (d <= 28) return 'FREQ=MONTHLY';
  const days = Array.from({ length: d - 27 }, (_, i) => String(28 + i)).join(',');
  return `FREQ=MONTHLY;BYMONTHDAY=${days};BYSETPOS=-1`;
}

/** Escapes a TEXT value: backslash, semicolon, comma and line breaks; other controls go. */
export function escapeText(value: string): string {
  return (
    value
      // eslint-disable-next-line no-control-regex -- RFC 5545 allows no control characters in TEXT.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n')
  );
}

const encoder = new TextEncoder();

/**
 * Folds a content line to at most 75 octets a line, continuing with CRLF and a space, never
 * inside a UTF-8 character.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    // Continuation lines start with a space, which counts towards their 75.
    const limit = out.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** `+0100`, `-0500`, or with seconds for old local mean times (`+005328`). */
function offsetText(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const total = Math.round(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${sign}${pad(h)}${pad(m)}${s ? pad(s) : ''}`;
}

/** The instants in [from, to) at which a zone's offset changes, found from `Intl` alone. */
function transitions(timeZone: string, from: number, to: number): number[] {
  const found: number[] = [];
  // A week is shorter than any gap between two changes of a zone's offset.
  const step = 7 * DAY;
  let t = from;
  let offset = offsetAt(t, timeZone);
  while (t < to) {
    const next = Math.min(t + step, to);
    const nextOffset = offsetAt(next, timeZone);
    if (nextOffset !== offset) {
      let lo = t;
      let hi = next;
      while (hi - lo > 1000) {
        const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
        if (offsetAt(mid, timeZone) === offset) lo = mid;
        else hi = mid;
      }
      found.push(hi);
      offset = nextOffset;
    }
    t = next;
  }
  return found;
}

/** The zones written lately, the one used longest ago first: a feed is asked for again and again. */
const written = new Map<string, readonly string[]>();
const MAX_WRITTEN = 50;
/** Some 200 years of daylight saving; anything longer is worked out each time, to bound memory. */
const MAX_WRITTEN_LINES = 2000;

/**
 * A `VTIMEZONE` for a zone over whole years, written out change by change. Calendars that know
 * the IANA name use their own rules; the rest read these.
 */
export function vtimezone(timeZone: string, fromYear: number, toYear: number): string[] {
  const key = `${timeZone} ${String(fromYear)} ${String(toYear)}`;
  const lines = written.get(key) ?? writeTimezone(timeZone, fromYear, toYear);
  written.delete(key);
  if (lines.length <= MAX_WRITTEN_LINES) written.set(key, lines);
  if (written.size > MAX_WRITTEN) written.delete(written.keys().next().value as string);
  return [...lines];
}

function writeTimezone(timeZone: string, fromYear: number, toYear: number): string[] {
  const start = zonedToInstant(`${pad(fromYear, 4)}-01-01T00:00`, timeZone);
  const end = zonedToInstant(`${pad(toYear + 1, 4)}-01-01T00:00`, timeZone);
  // Daylight saving is the offset above the year's lower one, in either hemisphere.
  const isDaylight = (at: number, offset: number) => {
    const y = new Date(at).getUTCFullYear();
    const low = Math.min(
      offsetAt(Date.UTC(y, 0, 1), timeZone),
      offsetAt(Date.UTC(y, 6, 1), timeZone),
    );
    return offset > low;
  };
  const observance = (at: number, from: number, to: number) => {
    const kind = isDaylight(at, to) ? 'DAYLIGHT' : 'STANDARD';
    return [
      `BEGIN:${kind}`,
      // The wall-clock time just before the change, in the offset it changes from.
      `DTSTART:${stamp(at + from)}`,
      `TZOFFSETFROM:${offsetText(from)}`,
      `TZOFFSETTO:${offsetText(to)}`,
      `END:${kind}`,
    ];
  };
  const first = offsetAt(start, timeZone);
  const lines = ['BEGIN:VTIMEZONE', `TZID:${timeZone}`, ...observance(start, first, first)];
  let before = first;
  for (const at of transitions(timeZone, start, end)) {
    const after = offsetAt(at, timeZone);
    lines.push(...observance(at, before, after));
    before = after;
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

/** A moment the deck shows, as a calendar event linking back to `url`. */
export function calendarEvent(event: PresentedEvent, uid: string, url: string): CalendarEvent {
  const repeat = event.repeat;
  const title = repeat ? withoutYears(event.template?.headline ?? event.headline) : event.headline;
  const eyebrow = repeat ? withoutYears(event.template?.eyebrow ?? event.eyebrow) : event.eyebrow;
  return {
    uid,
    title: title || 'A moment',
    description: [eyebrow, url].filter(Boolean).join('\n\n'),
    url,
    localDateTime: repeat ? repeat.first : event.localDateTime,
    timeZone: event.timeZone,
    repeat: repeat ? { every: repeat.every, startYear: repeat.startYear } : null,
  };
}

/**
 * The items of a moment's programme (M34) as calendar events of their own, on the moment's day,
 * repeating with it. `uid` is the moment's; each item adds its own id to it.
 */
export function programmeCalendar(
  event: PresentedEvent,
  uid: string,
  url: string,
): CalendarEvent[] {
  const programme = event.programme;
  if (!programme) return [];
  const repeat = event.repeat;
  const date = (repeat ? repeat.first : event.localDateTime).slice(0, 10);
  const moment = repeat ? withoutYears(event.template?.headline ?? event.headline) : event.headline;
  return programme.items.map((item) => ({
    uid: `${item.id}.${uid}`,
    title: item.title,
    description: [item.text, moment, url].filter(Boolean).join('\n\n'),
    url,
    localDateTime: `${date}T${item.time}`,
    timeZone: event.timeZone,
    repeat: repeat ? { every: repeat.every, startYear: repeat.startYear } : null,
    ...(item.place ? { location: item.place } : {}),
    timed: true,
  }));
}

function vevent(event: CalendarEvent, now: number): string[] {
  const allDay = wholeDay(event);
  const wall = wallOf(event.localDateTime);
  return [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${stamp(now)}Z`,
    allDay
      ? `DTSTART;VALUE=DATE:${stamp(wall, true)}`
      : `DTSTART;TZID=${event.timeZone}:${stamp(wall)}`,
    // A moment is an instant; give it an hour, or its day.
    allDay ? 'DURATION:P1D' : 'DURATION:PT1H',
    ...(event.repeat ? [`RRULE:${rrule(event.localDateTime, event.repeat)}`] : []),
    `SUMMARY:${escapeText(event.title)}`,
    ...(event.description ? [`DESCRIPTION:${escapeText(event.description)}`] : []),
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    `URL:${event.url}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
  ];
}

export type CalendarOptions = {
  events: readonly CalendarEvent[];
  now: number;
  /** The calendar's name in apps that subscribe to it. */
  name?: string;
};

/**
 * A whole iCalendar file: one event to download, or a deck's feed. Each zone gets a `VTIMEZONE`
 * covering its events' first years through ten years past `now`.
 */
export function calendarIcs({ events, now, name }: CalendarOptions): string {
  const nowYear = new Date(now).getUTCFullYear();
  const zones = new Map<string, { from: number; to: number }>();
  for (const event of events) {
    if (wholeDay(event)) continue;
    const year = parts(event.localDateTime).y;
    const span = zones.get(event.timeZone) ?? { from: year, to: year };
    span.from = Math.min(span.from, year);
    span.to = Math.max(span.to, year, event.repeat ? nowYear + 10 : year);
    zones.set(event.timeZone, span);
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Daymark//Daymark//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...(name
      ? [
          `X-WR-CALNAME:${escapeText(name)}`,
          'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
          'X-PUBLISHED-TTL:PT12H',
        ]
      : []),
    ...[...zones].flatMap(([zone, { from, to }]) => vtimezone(zone, from, to)),
    ...events.flatMap((event) => vevent(event, now)),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** The time a calendar link starts and ends at: wall-clock text, or the day for an all-day one. */
function span(local: LocalDateTime, timeZone: string) {
  const wall = wallOf(local);
  if (isAllDay(local)) {
    return { allDay: true, start: wall, end: wall + DAY, startInstant: 0, endInstant: 0 };
  }
  const startInstant = zonedToInstant(local, timeZone);
  const endInstant = startInstant + HOUR;
  return {
    allDay: false,
    start: wall,
    end: endInstant + offsetAt(endInstant, timeZone),
    startInstant,
    endInstant,
  };
}

/** Adds the moment to Google Calendar in its own zone, with its repeat rule. */
export function googleCalendarUrl(event: CalendarEvent): string {
  const s = span(event.localDateTime, event.timeZone);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${stamp(s.start, s.allDay)}/${stamp(s.end, s.allDay)}`,
    ctz: event.timeZone,
    details: event.description,
  });
  if (event.repeat) params.set('recur', `RRULE:${rrule(event.localDateTime, event.repeat)}`);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

const iso = (wall: number) => new Date(wall).toISOString().slice(0, 10);

/**
 * Adds the moment to Outlook.com. Its link takes no zone or repeat rule, so it gets the time a
 * visitor sees at `now` as an instant in UTC: one time, not every year.
 */
export function outlookCalendarUrl(event: CalendarEvent, now: number): string {
  const { localDateTime, timeZone, repeat } = event;
  const local = repeat
    ? occurrence({ localDateTime, timeZone, repeat }, now).localDateTime
    : localDateTime;
  const s = span(local, event.timeZone);
  const params = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: event.title,
    startdt: s.allDay ? iso(s.start) : new Date(s.startInstant).toISOString(),
    enddt: s.allDay ? iso(s.end) : new Date(s.endInstant).toISOString(),
    allday: String(s.allDay),
    body: event.description,
  });
  return `https://outlook.live.com/calendar/0/action/compose?${params.toString()}`;
}
