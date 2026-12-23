// Import (M39): moments from a calendar file (.ics), a list of birthdays (CSV) or contacts (.vcf).
// Pure and defensive: the text comes from anywhere, so every reader caps what it takes, never
// follows a reference to somewhere else (an ATTACH, a TZURL) and turns what it can't read into
// a skipped count instead of an error. Times become a wall clock plus an IANA zone.

import { occurrence, type Repeat } from './recurrence';
import { isLocalDateTime, isTimeZone, offsetAt, zonedToInstant, type LocalDateTime } from './time';

/** What the owner uploads or links. */
export type ImportKind = 'ics' | 'csv' | 'vcf';

/** The most text one import reads: a few years of a busy calendar. */
export const MAX_IMPORT_TEXT = 2_000_000;
/** The most entries one import reads; the rest are counted as left out. */
export const MAX_IMPORT_ENTRIES = 1000;

/** One moment the owner may bring in, shown in the preview with a checkbox. */
export type ImportCandidate = {
  /** Unique within one preview. */
  key: string;
  headline: string;
  eyebrow: string | null;
  localDateTime: LocalDateTime;
  timeZone: string;
  repeat: Repeat | null;
  /** Midnight is its time of day: the calendar doesn't hold it as a whole day. */
  timed?: true;
  /** Its next time is over: a one-off moment in the past. */
  past: boolean;
  /** The deck already holds a moment with this headline on this day. */
  duplicate: boolean;
  /** What changed on the way in, in a few plain words (“Repeats weekly; brought in once”). */
  note: string | null;
};

export type ImportPreview = {
  candidates: ImportCandidate[];
  /** Entries that couldn't be read (no date, cancelled, an unknown date) or went over the cap. */
  skipped: number;
};

export type ImportOptions = {
  /** The zone for times without one: floating times, whole days and birthdays. */
  timeZone: string;
  now: number;
  /** For CSV dates like 03/04/1990 that could be either: day first (most of the world) or not. */
  dayFirst?: boolean;
};

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate();

/** A wall-clock time in `timeZone` for an instant. */
function wallClock(instant: number, timeZone: string): LocalDateTime {
  const d = new Date(instant + offsetAt(instant, timeZone));
  const base = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return d.getUTCSeconds() ? `${base}:${pad(d.getUTCSeconds())}` : base;
}

/** Fills in `past` and sorts by the next time, repeating moments by their coming one. */
function finish(candidates: ImportCandidate[], now: number): ImportCandidate[] {
  const at = new Map<string, number>();
  for (const c of candidates) {
    const next = occurrence({ ...c, repeat: c.repeat ?? undefined }, now);
    at.set(c.key, next.instant);
    c.past = !c.repeat && next.instant < now;
  }
  // What is still to come first, soonest first; past ones after, the latest first.
  return candidates.sort((a, b) => {
    if (a.past !== b.past) return a.past ? 1 : -1;
    const d = (at.get(a.key) ?? 0) - (at.get(b.key) ?? 0);
    return a.past ? -d : d;
  });
}

// ── iCalendar ────────────────────────────────────────────────────────────────

type Property = { name: string; params: Map<string, string>; value: string };

/** Splits one unfolded content line into its name, parameters and value (RFC 5545 §3.1). */
function contentLine(line: string): Property | null {
  const nameEnd = line.search(/[;:]/);
  if (nameEnd <= 0) return null;
  const name = line.slice(0, nameEnd).toUpperCase();
  let i = nameEnd;
  const params = new Map<string, string>();
  while (line[i] === ';') {
    const eq = line.indexOf('=', i);
    if (eq < 0) return null;
    const key = line.slice(i + 1, eq).toUpperCase();
    i = eq + 1;
    let value = '';
    // A value may be quoted, and a quoted one may hold ; and :.
    for (;;) {
      if (line[i] === '"') {
        const close = line.indexOf('"', i + 1);
        if (close < 0) return null;
        value += line.slice(i + 1, close);
        i = close + 1;
      } else {
        const stop = line.slice(i).search(/[;:,]/);
        if (stop < 0) return null;
        value += line.slice(i, i + stop);
        i += stop;
      }
      if (line[i] !== ',') break;
      value += ',';
      i++;
    }
    params.set(key, value);
  }
  if (line[i] !== ':') return null;
  return { name, params, value: line.slice(i + 1) };
}

/** Unfolded lines: a line that starts with a space or tab continues the one before. */
function unfold(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r\n|\n|\r/)) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length) {
      lines[lines.length - 1] += raw.slice(1);
    } else if (raw) {
      lines.push(raw);
    }
  }
  return lines;
}

/** A TEXT value with its escapes undone (`\n`, `\,`, `\;`, `\\`). */
function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

// Outlook and Exchange write Windows zone names; the common ones, by their IANA equivalent.
const WINDOWS_ZONES: Record<string, string> = {
  UTC: 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Helsinki',
  'GTB Standard Time': 'Europe/Bucharest',
  'Russian Standard Time': 'Europe/Moscow',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Israel Standard Time': 'Asia/Jerusalem',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'Arabian Standard Time': 'Asia/Dubai',
  'India Standard Time': 'Asia/Kolkata',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'Singapore Standard Time': 'Asia/Singapore',
  'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'Mexico Standard Time': 'America/Mexico_City',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
};

/**
 * The IANA zone a calendar's TZID names, or null. Besides IANA names it knows Windows names and
 * the prefixed ones some apps write (`/mozilla.org/20050126_1/Europe/Berlin`), and a zone the file
 * defines itself with `X-LIC-LOCATION`.
 */
function ianaZone(tzid: string, locations: Map<string, string>): string | null {
  const name = tzid.trim();
  if (!name) return null;
  if (isTimeZone(name) && /^[A-Za-z]/.test(name)) return name;
  const windows = WINDOWS_ZONES[name];
  if (windows && isTimeZone(windows)) return windows;
  const tail = /([A-Za-z_]+\/[A-Za-z_+\-0-9]+(?:\/[A-Za-z_+\-0-9]+)?)$/.exec(name)?.[1];
  if (tail && isTimeZone(tail)) return tail;
  const location = locations.get(name);
  if (location && location !== name) return ianaZone(location, new Map());
  return null;
}

type IcsTime = { localDateTime: LocalDateTime; timeZone: string; note: string | null };

/** Where times without a zone of their own belong: floating ones, and whole days and UTC ones. */
type FallbackZones = {
  floating: string;
  own: string;
  /** The zone that keeps the hours the file defines for a TZID no list knows. */
  defined?: (tzid: string) => string | null;
};

/** DTSTART as a wall clock plus an IANA zone: whole days, UTC, a TZID or floating. */
function icsTime(
  prop: Property,
  zones: FallbackZones,
  locations: Map<string, string>,
): IcsTime | null {
  const value = prop.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (date) {
    const local = `${date[1] ?? ''}-${date[2] ?? ''}-${date[3] ?? ''}T00:00`;
    return isLocalDateTime(local)
      ? { localDateTime: local, timeZone: zones.own, note: null }
      : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const local = `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}${s ? `:${pad(s)}` : ''}`;
  if (!isLocalDateTime(local)) return null;
  if (m[7]) {
    // UTC: the same instant, on the owner's (or the calendar's) wall clock.
    const instant = Date.UTC(y, mo - 1, d, h, mi, s);
    return { localDateTime: wallClock(instant, zones.own), timeZone: zones.own, note: null };
  }
  const tzid = prop.params.get('TZID');
  if (tzid === undefined) return { localDateTime: local, timeZone: zones.floating, note: null };
  const zone = ianaZone(tzid, locations);
  if (zone) return { localDateTime: local, timeZone: zone, note: null };
  const defined = zones.defined?.(tzid.trim());
  if (defined) {
    return {
      localDateTime: local,
      timeZone: defined,
      note: `Time zone “${clip(tzid, 40)}” read as ${defined}, which keeps the same hours`,
    };
  }
  return {
    localDateTime: local,
    timeZone: zones.floating,
    note: `Time zone “${clip(tzid, 40)}” not known; read in ${zones.floating}`,
  };
}

const UTC_NAMES = new Set([
  'UTC',
  'Etc/UTC',
  'Etc/UCT',
  'Etc/Universal',
  'Etc/Zulu',
  'Zulu',
  'UCT',
]);

const UTC_ZONES: FallbackZones = { floating: 'UTC', own: 'UTC' };
const UTC_START: Property = { name: 'DTSTART', params: new Map(), value: '' };

type Rule = {
  freq: string;
  interval: number;
  bounded: boolean;
  byDay: boolean;
  parts: Map<string, string>;
};

function readRule(value: string): Rule {
  const parts = new Map(
    value.split(';').map((p) => {
      const [k = '', v = ''] = p.split('=');
      return [k.toUpperCase(), v.toUpperCase()] as const;
    }),
  );
  return {
    freq: parts.get('FREQ') ?? '',
    interval: Number(parts.get('INTERVAL') ?? '1') || 1,
    parts,
    bounded: parts.has('COUNT') || parts.has('UNTIL'),
    // Any of these picks other days than the first one's, which Daymark's repeat can't say.
    byDay:
      ['BYDAY', 'BYWEEKNO', 'BYYEARDAY', 'BYMONTHDAY', 'BYSETPOS', 'BYHOUR', 'BYMINUTE'].some((k) =>
        parts.has(k),
      ) || (parts.get('BYMONTH') ?? '').includes(','),
  };
}

const FREQ_WORDS: Record<string, string> = {
  SECONDLY: 'every second',
  MINUTELY: 'every minute',
  HOURLY: 'hourly',
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

/** How a calendar rule maps onto Daymark's yearly or monthly repeat, and what got lost. */
function repeatOf(rule: Rule): { repeat: Repeat | null; note: string | null } {
  const plain = rule.interval === 1 && !rule.byDay;
  if (plain && (rule.freq === 'YEARLY' || rule.freq === 'MONTHLY')) {
    return {
      repeat: { every: rule.freq === 'YEARLY' ? 'year' : 'month' },
      note: rule.bounded ? 'Its calendar stops repeating it; here it keeps on' : null,
    };
  }
  const words = FREQ_WORDS[rule.freq] ?? 'on a rule';
  return { repeat: null, note: `Repeats ${words} in the calendar; brought in once` };
}

const WEEK = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** The parts of a daily or weekly rule `nextOf` can follow; with any other it doesn't guess. */
const FOLLOWED = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'WKST', 'COUNT', 'UNTIL']);
/** The most days walked for one rule: about a century, all sums. */
const MAX_DAYS = 40_000;

/** 31 December 9999, the last day a moment can have. */
const LAST_DAY = 2_932_896;

const dayNumber = (local: string) =>
  Math.round(
    Date.UTC(Number(local.slice(0, 4)), Number(local.slice(5, 7)) - 1, Number(local.slice(8, 10))) /
      86_400_000,
  );

/** A day or a UTC time as `EXDATE` names it: `20261208`, or `20261208T180000Z`. */
const stampOf = (iso: string) => iso.replace(/[-:]|\.\d+/g, '');

/** What a value like `EXDATE`'s leaves out: UTC times whole, any other by its day. */
const leftOut = (prop: Property | undefined): string[] =>
  (prop?.value.toUpperCase().split(',') ?? []).map((v) =>
    v.trim().endsWith('Z') ? v.trim() : v.trim().slice(0, 8),
  );

/**
 * The next time of an event that repeats daily or weekly, or null when it has none left or the
 * rule says more than days of the week. `without` holds the times the calendar left out or moved
 * (`leftOut`). The rule counts days in `timeZone`: for a series in UTC, that is UTC.
 */
function nextOf(
  { localDateTime, timeZone }: Pick<IcsTime, 'localDateTime' | 'timeZone'>,
  { freq, interval, parts }: Rule,
  without: ReadonlySet<string>,
  now: number,
): LocalDateTime | null {
  if (freq !== 'DAILY' && freq !== 'WEEKLY') return null;
  if ([...parts.keys()].some((k) => k && !FOLLOWED.has(k))) return null;
  if (!Number.isInteger(interval) || interval < 1) return null;
  // Nobody's calendar starts before 1900, and the years below 100 aren't what they seem here.
  if (localDateTime < '1900') return null;
  const first = dayNumber(localDateTime);
  const weekday = (day: number) => (((day + 4) % 7) + 7) % 7; // Day 0, 1 January 1970: a Thursday.
  const named = parts
    .get('BYDAY')
    ?.split(',')
    .map((d) => WEEK.indexOf(d.trim()));
  if (named?.includes(-1)) return null;
  const days = new Set(named ?? (freq === 'WEEKLY' ? [weekday(first)] : [0, 1, 2, 3, 4, 5, 6]));
  const weekStart = Math.max(0, WEEK.indexOf(parts.get('WKST') ?? 'MO'));
  const firstWeek = first - ((weekday(first) - weekStart + 7) % 7);
  const on = (day: number) =>
    days.has(weekday(day)) &&
    (freq === 'DAILY'
      ? (day - first) % interval === 0
      : Math.floor((day - firstWeek) / 7) % interval === 0);

  const count = parts.has('COUNT') ? Number(parts.get('COUNT')) : Infinity;
  const until = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(
    parts.get('UNTIL') ?? '',
  );
  if (parts.has('UNTIL') && !until) return null;
  const today = dayNumber(wallClock(now, timeZone));
  if (today - first > MAX_DAYS) return null;
  let done = 0;
  // One interval past today is far enough for the next time, unless days are left out.
  const last = Math.min(
    first + MAX_DAYS,
    LAST_DAY,
    Math.max(today, first) + 7 * interval * (without.size + 2),
  );
  // Only a count needs the times already gone.
  const from = count === Infinity ? Math.max(first, today) : first;
  for (let day = from; day <= last && done < count; day++) {
    // The first time always counts, also on a day the rule doesn't name.
    if (day !== first && !on(day)) continue;
    done++;
    if (day < today) continue;
    const date = new Date(day * 86_400_000).toISOString().slice(0, 10);
    const local = `${date}${localDateTime.slice(10)}`;
    const instant = zonedToInstant(local, timeZone);
    if (until) {
      const [, y, mo, d, h, mi, s, utc] = until;
      const end = `${y ?? ''}-${mo ?? ''}-${d ?? ''}T${h ?? '23'}:${mi ?? '59'}:${s ?? '59'}`;
      if (utc ? instant > Date.parse(`${end}Z`) : local > end) return null;
    }
    if (instant < now || without.has(stampOf(date))) continue;
    if (!without.has(stampOf(new Date(instant).toISOString()))) return local;
  }
  return null;
}

/** A `STANDARD` or `DAYLIGHT` part of a zone the file defines: from `start`, `to` ahead of UTC. */
type ZonePart = { kind: string; start: string; to: number | null; rule: Rule | null };

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** At most this many zones of a file are worked out: each is compared with many. */
const MAX_DEFINED_ZONES = 20;

/** `+0130` in milliseconds. */
function utcOffset(value: string): number | null {
  const m = /^([+-])(\d{2})([0-5]\d)(?:[0-5]\d)?$/.exec(value.trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000 : null;
}

/** The wall-clock time in `year` when a part of a zone begins, as if UTC; null when it is unclear. */
function onsetIn(part: ZonePart, year: number): number | null {
  const start = /^\d{4}(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(part.start);
  if (!start || part.rule?.freq !== 'YEARLY') return null;
  const month = Number(part.rule.parts.get('BYMONTH') ?? start[1]);
  if (!(month >= 1 && month <= 12)) return null;
  const time = (Number(start[3]) * 60 + Number(start[4])) * 60_000;
  const byDay = part.rule.parts.get('BYDAY');
  if (byDay === undefined) return Date.UTC(year, month - 1, Number(start[2])) + time;
  const nth = /^([+-]?[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.exec(byDay);
  if (!nth) return null;
  const n = Number(nth[1]);
  const weekday = WEEKDAYS.indexOf(nth[2] ?? '');
  // From the month's first day on, or from its last day back.
  const edge = new Date(Date.UTC(year, n > 0 ? month - 1 : month, n > 0 ? 1 : 0));
  const away =
    n > 0 ? (weekday - edge.getUTCDay() + 7) % 7 : -((edge.getUTCDay() - weekday + 7) % 7);
  return edge.getTime() + (away + 7 * (n > 0 ? n - 1 : n + 1)) * 86_400_000 + time;
}

/** What a zone the file defines is ahead of UTC through `year`; null when that is unclear. */
function hoursIn(
  all: readonly ZonePart[],
  year: number,
): { at: (instant: number) => number; onsets: number[] } | null {
  // A rule with an end is a zone's past.
  const parts = all.filter((p) => !p.rule?.bounded);
  const [one, other] = parts;
  if (!one || one.to === null) return null;
  const first = one.to;
  // Only summer time: the part in force on one day, which says nothing of the winter.
  if (!other) return one.kind === 'STANDARD' ? { at: () => first, onsets: [] } : null;
  if (parts.length > 2 || other.to === null) return null;
  const second = other.to;
  const a = onsetIn(one, year);
  const b = onsetIn(other, year);
  if (a === null || b === null) return null;
  // Each begins by the clock of the one before it.
  const from = a - second;
  const until = b - first;
  const at = (t: number) =>
    from < until
      ? t >= from && t < until
        ? first
        : second
      : t >= until && t < from
        ? second
        : first;
  return { at, onsets: [from, until] };
}

/** The first of `zones` that keeps the same hours all through `year`. */
function sameHours(parts: readonly ZonePart[], zones: Iterable<string>, year: number) {
  const hours = hoursIn(parts, year);
  if (!hours) return null;
  // Through the year, and an hour to each side of a change.
  const times = [
    ...hours.onsets.flatMap((t) => [t - 3_600_000, t + 3_600_000]),
    ...Array.from({ length: 73 }, (_, i) => Date.UTC(year, 0, 1 + 5 * i, 12)),
  ];
  for (const zone of zones) {
    if (isTimeZone(zone) && times.every((t) => offsetAt(t, zone) === hours.at(t))) return zone;
  }
  return null;
}

/** Events from an iCalendar file. Nothing it names elsewhere (attachments, zone URLs) is fetched. */
export function readIcs(text: string, options: ImportOptions): ImportPreview {
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 4096))) {
    throw new ImportError('That isn’t a calendar file (.ics)');
  }
  const lines = unfold(text.slice(0, MAX_IMPORT_TEXT));
  // The calendar's own zone (Google writes one) is a better guess than the owner's for floating
  // times; zones the file defines may say which IANA zone they are.
  let calendarZone: string | null = null;
  const locations = new Map<string, string>();
  const definitions = new Map<string, ZonePart[]>();
  let part: ZonePart | null = null;
  const events: Map<string, Property>[] = [];
  /** The times each event's calendar left out of its rule. */
  const without = new Map<Map<string, Property>, Set<string>>();
  const stack: string[] = [];
  let current: Map<string, Property> | null = null;
  let tzid: string | null = null;
  let skipped = 0;
  for (const line of lines) {
    const prop = contentLine(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN') {
      const kind = prop.value.trim().toUpperCase();
      if (stack.length > 8) throw new ImportError('That calendar file nests too deep to read');
      stack.push(kind);
      if (kind === 'VEVENT' && stack.length === 2) {
        if (events.length >= MAX_IMPORT_ENTRIES) {
          skipped++;
        } else {
          current = new Map();
          events.push(current);
        }
      }
      if (kind === 'VTIMEZONE') tzid = null;
      if ((kind === 'STANDARD' || kind === 'DAYLIGHT') && tzid) {
        part = { kind, start: '', to: null, rule: null };
        const parts = definitions.get(tzid) ?? [];
        if (parts.length < 100) parts.push(part);
        definitions.set(tzid, parts);
      }
      continue;
    }
    if (prop.name === 'END') {
      // An END without its BEGIN is ignored; one that closes an outer part closes what's inside.
      const at = stack.lastIndexOf(prop.value.trim().toUpperCase());
      if (at < 0) continue;
      if (stack.slice(at).includes('VEVENT')) current = null;
      stack.length = at;
      continue;
    }
    const inside = stack.at(-1);
    if (inside === 'VCALENDAR' && prop.name === 'X-WR-TIMEZONE') {
      const zone = ianaZone(prop.value, new Map());
      if (zone) calendarZone = zone;
    } else if (inside === 'VTIMEZONE') {
      // Text here, with its commas escaped; quoted where an event names it.
      if (prop.name === 'TZID') tzid = unescapeText(prop.value).trim();
      if (prop.name === 'X-LIC-LOCATION' && tzid)
        locations.set(tzid, unescapeText(prop.value).trim());
    } else if ((inside === 'STANDARD' || inside === 'DAYLIGHT') && part) {
      if (prop.name === 'DTSTART') part.start = prop.value.trim();
      if (prop.name === 'TZOFFSETTO') part.to = utcOffset(prop.value);
      if (prop.name === 'RRULE') part.rule = readRule(prop.value.trim());
    } else if (inside === 'VEVENT' && current && prop.name === 'EXDATE') {
      // Days left out may come on one line or on several.
      const days = without.get(current) ?? new Set();
      for (const day of leftOut(prop)) days.add(day);
      without.set(current, days);
    } else if (inside === 'VEVENT' && current && !current.has(prop.name)) {
      // An alarm or other part inside the event has its own properties; only the event's count.
      current.set(prop.name, prop);
    }
  }

  const floating = calendarZone ?? options.timeZone;
  // A calendar kept in UTC (Google's public holidays) says nothing about where its days are: a
  // whole day there is the owner's day, not one that begins at midnight in Greenwich.
  const own = UTC_NAMES.has(floating) ? options.timeZone : floating;
  const matched = new Map<string, string | null>();
  const defined = (name: string) => {
    const known = matched.get(name);
    if (known !== undefined || matched.size >= MAX_DEFINED_ZONES) return known ?? null;
    // The owner's own zone first: many keep the same hours, and this name is the likeliest.
    const candidates = new Set([own, options.timeZone, ...Object.values(WINDOWS_ZONES)]);
    const year = new Date(options.now).getUTCFullYear();
    const zone = sameHours(definitions.get(name) ?? [], candidates, year);
    matched.set(name, zone);
    return zone;
  };
  const zones: FallbackZones = { floating, own, defined };
  // The times of a series that were changed, moved or cancelled, by the series' UID.
  const changed = new Map<string, Map<string, Property>[]>();
  for (const event of events) {
    const uid = event.get('UID')?.value.trim();
    if (!uid || !event.has('RECURRENCE-ID')) continue;
    const others = changed.get(uid);
    if (others) others.push(event);
    else changed.set(uid, [event]);
  }
  /** The next time of an event whose rule Daymark can't repeat; null when none is known. */
  const nextTime = (event: Map<string, Property>, time: IcsTime, rule: Rule) => {
    const others = changed.get(event.get('UID')?.value.trim() ?? '') ?? [];
    const out = new Set(without.get(event));
    const times: LocalDateTime[] = [];
    for (const other of others) {
      for (const day of leftOut(other.get('RECURRENCE-ID'))) out.add(day);
      const start = other.get('DTSTART');
      if (!start || other.get('STATUS')?.value.trim().toUpperCase() === 'CANCELLED') continue;
      const moved = icsTime(start, zones, locations);
      if (!moved) continue;
      const at = zonedToInstant(moved.localDateTime, moved.timeZone);
      if (at >= options.now) times.push(wallClock(at, time.timeZone));
    }
    const value = event.get('DTSTART')?.value.trim() ?? '';
    const utc = /Z$/i.test(value) && icsTime({ ...UTC_START, value }, UTC_ZONES, locations);
    const next = nextOf(utc || time, rule, out, options.now);
    if (next) times.push(utc ? wallClock(zonedToInstant(next, 'UTC'), time.timeZone) : next);
    return times.sort()[0] ?? null;
  };
  const seen = new Set<string>();
  const candidates: ImportCandidate[] = [];
  for (const [index, event] of events.entries()) {
    const start = event.get('DTSTART');
    const status = event.get('STATUS')?.value.trim().toUpperCase();
    // A RECURRENCE-ID changes one time of a series; the series itself stands for it.
    if (!start || status === 'CANCELLED' || event.has('RECURRENCE-ID')) {
      skipped++;
      continue;
    }
    const time = icsTime(start, zones, locations);
    if (!time) {
      skipped++;
      continue;
    }
    const uid = event.get('UID')?.value.trim() ?? '';
    if (uid && seen.has(uid)) {
      skipped++;
      continue;
    }
    if (uid) seen.add(uid);
    const rruleProp = event.get('RRULE');
    const rule = rruleProp ? readRule(rruleProp.value) : null;
    const { repeat, note: ruleNote } = rule ? repeatOf(rule) : { repeat: null, note: null };
    // One that comes in once does so at its next time; the first is often long past.
    if (rule && !repeat) {
      time.localDateTime = nextTime(event, time, rule) ?? time.localDateTime;
    }
    // A UTC start repeats at the same UTC time in the calendar, but here at the same wall clock.
    const utcNote =
      repeat && /Z$/i.test(start.value.trim())
        ? `Repeats at ${time.localDateTime.slice(11, 16)} ${time.timeZone} time, also across daylight saving`
        : null;
    const summary = oneLine(unescapeText(event.get('SUMMARY')?.value ?? ''));
    const location = oneLine(unescapeText(event.get('LOCATION')?.value ?? '').split('\n')[0] ?? '');
    candidates.push({
      key: `e${String(index)}`,
      headline: clip(summary || 'Untitled event', 140),
      eyebrow: location ? clip(location, 80) : null,
      localDateTime: time.localDateTime,
      timeZone: time.timeZone,
      repeat,
      ...(/T00:00(:00)?$/.test(time.localDateTime) && /T/i.test(start.value)
        ? { timed: true as const }
        : {}),
      past: false,
      duplicate: false,
      note: [time.note, ruleNote, utcNote].filter(Boolean).join('. ') || null,
    });
  }
  return { candidates: finish(candidates, options.now), skipped };
}

// ── Birthdays ────────────────────────────────────────────────────────────────

/** A birthday as read: month and day, and the year when it is known. */
type Birthday = { name: string; year: number | null; month: number; day: number };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A real year, or null for a missing one and the placeholders apps write (Apple's 1604, 0000). */
const knownYear = (y: number | null) => (y && y > 1604 && y < 10000 ? y : null);

function birthday(name: string, year: number | null, month: number, day: number): Birthday | null {
  if (!name || month < 1 || month > 12 || day < 1) return null;
  const y = knownYear(year);
  // Without a year, 29 February is still a day: check it against a leap year.
  if (day > daysIn(y ?? 2000, month)) return null;
  return { name, year: y, month, day };
}

/**
 * A date as people write it: `1990-03-14`, `--03-14`, `14.3.1990`, `14/3/1990` (or `3/14/1990`,
 * by `dayFirst` when both parts could be a month), `14 March 1990`, `March 14`.
 */
function readDate(
  raw: string,
  dayFirst: boolean,
): { y: number | null; m: number; d: number } | null {
  const s = raw.trim().toLowerCase();
  let m = /^(\d{4})-?(\d{2})-?(\d{2})(?:t.*)?$/.exec(s);
  if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  m = /^--(\d{2})-?(\d{2})$/.exec(s);
  if (m) return { y: null, m: Number(m[1]), d: Number(m[2]) };
  m = /^(\d{1,2})\.\s?(\d{1,2})\.?(?:\s?(\d{4}))?$/.exec(s);
  if (m) return { y: m[3] ? Number(m[3]) : null, m: Number(m[2]), d: Number(m[1]) };
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = m[3] ? Number(m[3]) : null;
    const first = a > 12 ? true : b > 12 ? false : dayFirst;
    return first ? { y, m: b, d: a } : { y, m: a, d: b };
  }
  const month = (word: string) => MONTHS.indexOf(word.slice(0, 3)) + 1;
  m = /^(\d{1,2})\.?\s+([a-z]+)\.?,?(?:\s+(\d{4}))?$/.exec(s);
  if (m && month(m[2] ?? '') > 0) {
    return { y: m[3] ? Number(m[3]) : null, m: month(m[2] ?? ''), d: Number(m[1]) };
  }
  m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}))?$/.exec(s);
  if (m && month(m[1] ?? '') > 0) {
    return { y: m[3] ? Number(m[3]) : null, m: month(m[1] ?? ''), d: Number(m[2]) };
  }
  return null;
}

/** RFC 4180 rows, with the delimiter (comma, semicolon or tab) guessed from the first line. */
function csvRows(text: string): { rows: string[][]; extra: number } {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const);
  const delimiter = counts.sort((a, b) => b[1] - a[1])[0]?.[0] ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      // Past the cap, only count the lines left.
      if (rows.length > MAX_IMPORT_ENTRIES + 1) {
        return {
          rows,
          extra: text
            .slice(i + 1)
            .split(/\r?\n/)
            .filter((l) => l.trim()).length,
        };
      }
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return { rows, extra: 0 };
}

const header = (cell: string) =>
  cell
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
const NAME_COLUMNS = ['name', 'fullname', 'displayname', 'contact', 'navn'];
const FIRST_COLUMNS = ['firstname', 'givenname', 'fornavn'];
const LAST_COLUMNS = ['lastname', 'familyname', 'surname', 'efternavn'];
const DATE_COLUMNS = [
  'birthday',
  'birthdate',
  'dateofbirth',
  'born',
  'date',
  'dob',
  'fdselsdag',
  'fdselsdato',
];

/**
 * Birthdays from a CSV: a header naming a name column (or first and last name) and a birthday
 * column, as Google and Outlook contacts exports have; or, without one, the name then the date.
 */
function csvBirthdays(text: string, dayFirst: boolean): { found: Birthday[]; skipped: number } {
  const read = csvRows(text.replace(/^\uFEFF/, ''));
  const rows = read.rows.filter((r) => r.some((c) => c.trim()));
  const head = (rows[0] ?? []).map(header);
  const at = (names: string[]) => head.findIndex((h) => names.includes(h));
  let nameAt = at(NAME_COLUMNS);
  const firstAt = at(FIRST_COLUMNS);
  const lastAt = at(LAST_COLUMNS);
  let dateAt = at(DATE_COLUMNS);
  const hasHeader = dateAt >= 0 && (nameAt >= 0 || firstAt >= 0);
  if (!hasHeader) {
    nameAt = 0;
    dateAt = 1;
  }
  const found: Birthday[] = [];
  let skipped = 0;
  for (const row of rows.slice(hasHeader ? 1 : 0, (hasHeader ? 1 : 0) + MAX_IMPORT_ENTRIES)) {
    const name = oneLine(
      hasHeader && nameAt < 0
        ? `${row[firstAt] ?? ''} ${lastAt >= 0 ? (row[lastAt] ?? '') : ''}`
        : (row[nameAt] ?? ''),
    );
    const date = readDate(row[dateAt] ?? '', dayFirst);
    const b = date && birthday(name, date.y, date.m, date.d);
    if (b) found.push(b);
    else skipped++;
  }
  skipped += Math.max(0, rows.length - (hasHeader ? 1 : 0) - MAX_IMPORT_ENTRIES) + read.extra;
  return { found, skipped };
}

/** Birthdays from vCards (`BDAY`), named by `FN` or else `N`. Photos and URLs are ignored. */
function vcardBirthdays(text: string): { found: Birthday[]; skipped: number } {
  if (!/BEGIN:VCARD/i.test(text.slice(0, 4096))) {
    throw new ImportError('That isn’t a contacts file (.vcf)');
  }
  const found: Birthday[] = [];
  let skipped = 0;
  let card: Map<string, Property> | null = null;
  let cards = 0;
  for (const line of unfold(text)) {
    const prop = contentLine(line.replace(/^item\d+\./i, ''));
    if (!prop) continue;
    if (prop.name === 'BEGIN' && /^vcard$/i.test(prop.value.trim())) {
      card = new Map();
      continue;
    }
    if (prop.name === 'END' && card) {
      if (++cards > MAX_IMPORT_ENTRIES) {
        skipped++;
        card = null;
        continue;
      }
      const bday = card.get('BDAY');
      if (!bday) {
        // A contact without a birthday isn't one to count down to; no need to mention it.
        card = null;
        continue;
      }
      const n = (card.get('N')?.value ?? '').split(';').map(unescapeText);
      const name = oneLine(
        unescapeText(card.get('FN')?.value ?? '') || `${n[1] ?? ''} ${n[0] ?? ''}`,
      );
      // Apple writes an unknown year as 1604 and says so.
      const omitYear = bday.params.has('X-APPLE-OMIT-YEAR');
      const date = readDate(bday.value, false);
      const b = date && birthday(name, omitYear ? null : date.y, date.m, date.d);
      if (b) found.push(b);
      else skipped++;
      card = null;
      continue;
    }
    if (card && !card.has(prop.name)) card.set(prop.name, prop);
  }
  return { found, skipped };
}

/** The headline for a birthday: with an age when the year is known (`{years}` fills it in). */
function birthdayCandidate(b: Birthday, index: number, options: ImportOptions): ImportCandidate {
  const name = clip(b.name, 100);
  let year = b.year;
  if (year === null) {
    // No year: start this year in the owner's zone (the last leap year for 29 February).
    year = Number(wallClock(options.now, options.timeZone).slice(0, 4));
    while (b.day > daysIn(year, b.month)) year--;
  }
  return {
    key: `b${String(index)}`,
    headline: b.year === null ? `${name}’s birthday` : `${name} turns {years}`,
    eyebrow: 'Birthday',
    localDateTime: `${pad(year, 4)}-${pad(b.month)}-${pad(b.day)}T00:00`,
    timeZone: options.timeZone,
    repeat: b.year === null ? { every: 'year' } : { every: 'year', startYear: b.year },
    past: false,
    duplicate: false,
    note: null,
  };
}

/** Thrown for a file that isn't what it says it is; its message is for the owner. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Reads an uploaded or fetched file into moments to choose from. Throws `ImportError`. */
export function readImport(kind: ImportKind, text: string, options: ImportOptions): ImportPreview {
  if (text.length > MAX_IMPORT_TEXT) {
    throw new ImportError('That file is too large to import; 2 MB is the most');
  }
  if (kind === 'ics') return readIcs(text, options);
  const { found, skipped } =
    kind === 'csv' ? csvBirthdays(text, options.dayFirst ?? true) : vcardBirthdays(text);
  const candidates = finish(
    found.map((b, i) => birthdayCandidate(b, i, options)),
    options.now,
  );
  return { candidates, skipped };
}

// ── Duplicates and saving ────────────────────────────────────────────────────

const sameWords = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The day a moment falls on, or for a yearly one its month and day. */
function dayKey(e: { localDateTime: string; repeat?: Repeat | null | undefined }): string {
  return e.repeat?.every === 'year' ? e.localDateTime.slice(5, 10) : e.localDateTime.slice(0, 10);
}

/**
 * Marks the candidates the deck already holds: the same headline on the same day (for a yearly
 * moment, the same month and day). Marked ones start unticked; the owner may still tick them.
 */
export function markDuplicates(
  candidates: ImportCandidate[],
  existing: readonly {
    headline: string;
    localDateTime: string;
    repeat?: Repeat | null | undefined;
  }[],
): ImportCandidate[] {
  const held = new Set(existing.map((e) => `${dayKey(e)} ${sameWords(e.headline)}`));
  return candidates.map((c) => ({
    ...c,
    duplicate: held.has(`${dayKey(c)} ${sameWords(c.headline)}`),
  }));
}
