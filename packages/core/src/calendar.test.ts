// Tests for the iCalendar files.
import { describe, expect, it, vi } from 'vitest';

import {
  calendarEvent,
  calendarIcs,
  escapeText,
  foldLine,
  googleCalendarUrl,
  outlookCalendarUrl,
  rrule,
  withoutYears,
  type CalendarEvent,
} from './calendar';
import { presentDeck } from './deck';
import { sampleDeck, sampleEvent } from './fixtures';
import { nthTime, type Repeat } from './recurrence';
import { DEFAULT_SETTINGS } from './schema';
import { zonedToInstant } from './time';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const CPH = 'Europe/Copenhagen';
const NYC = 'America/New_York';

// A small RFC 5545 reader: enough to prove the output parses and means what it should.

type Prop = { name: string; params: Record<string, string>; value: string };
type Component = { name: string; props: Prop[]; children: Component[] };

const octets = (s: string) => new TextEncoder().encode(s).length;

function parseIcs(text: string): Component {
  expect(text.endsWith('\r\n')).toBe(true);
  const physical = text.slice(0, -2).split('\r\n');
  for (const line of physical) {
    expect(line).not.toMatch(/[\r\n]/);
    expect(octets(line)).toBeLessThanOrEqual(75);
  }
  // Unfold: a line starting with a space or tab continues the one before.
  const lines: string[] = [];
  for (const line of physical) {
    if (/^[ \t]/.test(line)) lines[lines.length - 1] += line.slice(1);
    else lines.push(line);
  }
  const root: Component = { name: '', props: [], children: [] };
  const stack = [root];
  for (const line of lines) {
    const m = /^([A-Z0-9-]+)((?:;[A-Z0-9-]+=[^;:]*)*):(.*)$/.exec(line);
    if (!m) throw new Error(`Not a content line: ${line}`);
    const [, name = '', rawParams = '', value = ''] = m;
    const params = Object.fromEntries(
      rawParams
        .split(';')
        .filter(Boolean)
        .map((p) => p.split('=') as [string, string]),
    );
    const top = stack[stack.length - 1] as Component;
    if (name === 'BEGIN') {
      const child: Component = { name: value, props: [], children: [] };
      top.children.push(child);
      stack.push(child);
    } else if (name === 'END') {
      expect(top.name).toBe(value);
      stack.pop();
    } else {
      top.props.push({ name, params, value });
    }
  }
  expect(stack).toHaveLength(1);
  expect(root.children).toHaveLength(1);
  return root.children[0] as Component;
}

const prop = (c: Component, name: string) => c.props.find((p) => p.name === name);
const children = (c: Component, name: string) => c.children.filter((k) => k.name === name);

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

const wall = (v: string) =>
  Date.UTC(
    +v.slice(0, 4),
    +v.slice(4, 6) - 1,
    +v.slice(6, 8),
    +v.slice(9, 11),
    +v.slice(11, 13),
    +v.slice(13, 15),
  );

const offsetMs = (v: string) =>
  (v.startsWith('-') ? -1 : 1) *
  (Number(v.slice(1, 3)) * 3600 + Number(v.slice(3, 5)) * 60 + Number(v.slice(5, 7) || 0)) *
  1000;

/**
 * The instant a local time has in a `VTIMEZONE`: of the offsets that fit, the earliest instant;
 * a time skipped by a jump is read with the offset from before it (as `zonedToInstant` does).
 */
function resolve(tz: Component, local: string): number {
  const t = wall(local);
  // Each observance's DTSTART is wall-clock time in the offset before it.
  const onsets = tz.children
    .map((o) => ({
      at: wall(prop(o, 'DTSTART')?.value ?? '') - offsetMs(prop(o, 'TZOFFSETFROM')?.value ?? ''),
      to: offsetMs(prop(o, 'TZOFFSETTO')?.value ?? ''),
    }))
    .sort((a, b) => a.at - b.at);
  const offsetAtInstant = (i: number) => {
    let found: number | null = null;
    for (const o of onsets) if (o.at <= i) found = o.to;
    if (found === null) throw new Error(`No observance for ${local}`);
    return found;
  };
  const fits = [...new Set(onsets.map((o) => o.to))]
    .map((off) => t - off)
    .filter((i) => offsetAtInstant(i) === t - i)
    .sort((a, b) => a - b);
  if (fits[0] !== undefined) return fits[0];
  const before = onsets.filter((o) => o.at <= t - offsetAtInstant(t)).at(-2) ?? onsets[0];
  return t - (before?.to ?? 0);
}

const toLocal = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

/** Expands the rules `rrule` writes, month by month, as a calendar app would. */
function expand(rule: string, first: string, count: number): string[] {
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=') as [string, string]));
  const start = new Date(wall(first.replace(/[-:]/g, '').padEnd(15, '0')));
  const time = first.slice(10);
  const days = parts.BYMONTHDAY?.split(',').map(Number) ?? [start.getUTCDate()];
  const step = parts.FREQ === 'YEARLY' ? 12 : 1;
  const out: string[] = [];
  for (let k = 0; out.length < count; k++) {
    const y = start.getUTCFullYear();
    const months = y * 12 + start.getUTCMonth() + k * step;
    const yy = Math.floor(months / 12);
    const mm = months % 12;
    if (parts.BYMONTH && Number(parts.BYMONTH) !== mm + 1) continue;
    const inMonth = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    const valid = days.filter((d) => d <= inMonth);
    const day = parts.BYSETPOS === '-1' ? valid[valid.length - 1] : valid[0];
    if (day === undefined) continue;
    out.push(
      `${String(yy).padStart(4, '0')}-${String(mm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}${time}`,
    );
  }
  return out;
}

const event = (overrides: Partial<CalendarEvent> = {}): CalendarEvent => ({
  uid: 'ev-lisbon@daymark.example',
  title: 'Counting down to a week of sun',
  description: 'Aalborg · New Year’s Eve\n\nhttps://daymark.example/d/winter',
  url: 'https://daymark.example/d/winter',
  localDateTime: '2027-02-14T09:40',
  timeZone: CPH,
  repeat: null,
  ...overrides,
});

describe('text', () => {
  it('escapes backslashes, semicolons, commas and line breaks', () => {
    expect(escapeText('a\\b; c, d\ne\r\nf')).toBe('a\\\\b\\; c\\, d\\ne\\nf');
    expect(escapeText('tab\there\u0007')).toBe('tab\there');
  });

  it('folds lines at 75 octets without splitting a character', () => {
    const line = `SUMMARY:${'æøå 🎉 '.repeat(30)}`;
    const folded = foldLine(line);
    const lines = folded.split('\r\n');
    expect(lines.length).toBeGreaterThan(3);
    for (const l of lines) expect(octets(l)).toBeLessThanOrEqual(75);
    expect(lines.map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(line);
    expect(foldLine('SHORT:line')).toBe('SHORT:line');
  });

  it('round-trips awkward words through a file', () => {
    const title = 'Mira, Jonas & Ana; “together” \\ again\nand again '.repeat(4).trim();
    const vcal = parseIcs(calendarIcs({ events: [event({ title })], now: NOW }));
    const vevent = children(vcal, 'VEVENT')[0] as Component;
    expect(unescapeText(prop(vevent, 'SUMMARY')?.value ?? '')).toBe(title);
  });

  it('leaves {years} out of a repeating moment’s title', () => {
    expect(withoutYears('Ana turns {years}')).toBe('Ana turns');
    expect(withoutYears('{years} years of us!')).toBe('years of us!');
    expect(withoutYears('Ana turns {years}!')).toBe('Ana turns!');
    expect(withoutYears(' Ana \t turns {years} , at last {years} !')).toBe('Ana turns, at last!');
  });

  it('tidies very long text in no time', () => {
    const start = performance.now();
    expect(withoutYears(`Ana${' '.repeat(50_000)}turns`)).toBe('Ana turns');
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('a feed asked for again', () => {
  const lookups = (work: () => unknown) => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      work();
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  };
  const feed = (timeZone: string, localDateTime = '1950-06-14T15:00') =>
    calendarIcs({
      events: [event({ timeZone, localDateTime, repeat: { every: 'year' } })],
      now: NOW,
    });

  it('works out a zone’s changes once, and answers the same', () => {
    let first = '';
    let second = '';
    expect(lookups(() => (first = feed('Europe/Lisbon')))).toBeGreaterThan(4000);
    expect(lookups(() => (second = feed('Europe/Lisbon')))).toBe(0);
    expect(second).toBe(first);
  });

  it('keeps zones and spans of years apart', () => {
    const lisbon = feed('Europe/Lisbon');
    expect(feed('Asia/Tokyo')).toContain('TZID:Asia/Tokyo');
    expect(feed('Europe/Lisbon', '2020-06-14T15:00')).not.toBe(lisbon);
    expect(feed('Europe/Lisbon', '2020-06-14T15:00')).not.toContain('DTSTART:1950');
    expect(feed('Europe/Lisbon')).toBe(lisbon);
  });

  it('forgets the zone asked for longest ago', () => {
    // Moments that happen once span one year each: little work, many entries.
    const once = (timeZone: string, year: number) =>
      calendarIcs({
        events: [event({ timeZone, localDateTime: `${String(year)}-06-14T15:00` })],
        now: NOW,
      });
    once('Europe/Madrid', 2020);
    expect(lookups(() => once('Europe/Madrid', 2020))).toBe(0);
    for (let year = 1960; year < 2010; year++) once('Asia/Tokyo', year);
    expect(lookups(() => once('Europe/Madrid', 2020))).toBeGreaterThan(0);
  });
});

describe('rrule', () => {
  const rule = (local: string, every: Repeat['every']) => rrule(local, { every });

  it('repeats plainly when every year or month has the day', () => {
    expect(rule('2020-06-14T00:00', 'year')).toBe('FREQ=YEARLY');
    expect(rule('2027-01-31T18:00', 'year')).toBe('FREQ=YEARLY');
    expect(rule('2027-01-28T18:00', 'month')).toBe('FREQ=MONTHLY');
  });

  it('puts yearly 29 February on the 28th in common years, as Daymark does', () => {
    const r = rule('2024-02-29T08:00', 'year');
    expect(r).toBe('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1');
    const daymark = Array.from({ length: 9 }, (_, k) => nthTime('2024-02-29T08:00', 'year', k));
    expect(expand(r, '2024-02-29T08:00', 9)).toEqual(daymark);
  });

  it('puts monthly 29th, 30th and 31st on the last day of shorter months', () => {
    for (const first of ['2027-01-31T18:00', '2027-01-30T07:15', '2027-03-29T12:00']) {
      const r = rule(first, 'month');
      expect(r).toMatch(/^FREQ=MONTHLY;BYMONTHDAY=28(,\d\d)+;BYSETPOS=-1$/);
      const daymark = Array.from({ length: 30 }, (_, k) => nthTime(first, 'month', k));
      expect(expand(r, first, 30)).toEqual(daymark);
    }
  });
});

describe('calendarIcs', () => {
  it('writes one event with its local time, its zone and a link back', () => {
    const vcal = parseIcs(calendarIcs({ events: [event()], now: NOW }));
    expect(prop(vcal, 'VERSION')?.value).toBe('2.0');
    expect(prop(vcal, 'X-WR-CALNAME')).toBeUndefined();
    const vevent = children(vcal, 'VEVENT')[0] as Component;
    const start = prop(vevent, 'DTSTART');
    expect(start?.params).toEqual({ TZID: CPH });
    expect(start?.value).toBe('20270214T094000');
    expect(prop(vevent, 'DURATION')?.value).toBe('PT1H');
    expect(prop(vevent, 'DTSTAMP')?.value).toBe('20261205T120000Z');
    expect(prop(vevent, 'UID')?.value).toBe('ev-lisbon@daymark.example');
    expect(prop(vevent, 'URL')?.value).toBe('https://daymark.example/d/winter');
    expect(prop(vevent, 'RRULE')).toBeUndefined();
    // Never a fixed offset or UTC time on the event itself.
    expect(vevent.props.filter((p) => /T\d{6}Z$/.test(p.value)).map((p) => p.name)).toEqual([
      'DTSTAMP',
    ]);
    const tz = children(vcal, 'VTIMEZONE');
    expect(tz.map((z) => prop(z, 'TZID')?.value)).toEqual([CPH]);
  });

  for (const [zone, winter, summer] of [
    [CPH, '2027-01-15T09:00', '2027-04-15T09:00'],
    [NYC, '2027-01-15T09:00', '2027-04-15T09:00'],
  ] as const) {
    it(`keeps the wall-clock time across daylight saving in ${zone}`, () => {
      const monthly = event({ localDateTime: winter, timeZone: zone, repeat: { every: 'month' } });
      const vcal = parseIcs(calendarIcs({ events: [monthly], now: NOW }));
      const tz = children(vcal, 'VTIMEZONE')[0] as Component;
      expect(children(tz, 'DAYLIGHT').length).toBeGreaterThan(0);
      const vevent = children(vcal, 'VEVENT')[0] as Component;
      const rule = prop(vevent, 'RRULE')?.value ?? '';
      expect(rule).toBe('FREQ=MONTHLY');
      // Every time over two years lands at 09:00 local, whatever the offset that day.
      for (const local of expand(rule, winter, 24)) {
        expect(resolve(tz, local.replace(/[-:]/g, '') + '00')).toBe(zonedToInstant(local, zone));
      }
      const offsetOf = (local: string) =>
        resolve(tz, local.replace(/[-:]/g, '') + '00') - Date.parse(`${local}:00Z`);
      expect(offsetOf(summer)).not.toBe(offsetOf(winter));
    });
  }

  it('resolves times on the very day the clocks change', () => {
    // Copenhagen moves from +01:00 to +02:00 at 02:00 on 28 March 2027; New York at 02:00 on 14 March.
    const events = [
      event({ uid: 'a', localDateTime: '2027-03-28T01:30', timeZone: CPH }),
      event({ uid: 'b', localDateTime: '2027-03-28T03:30', timeZone: CPH }),
      event({ uid: 'c', localDateTime: '2027-11-07T01:30', timeZone: NYC }),
      event({ uid: 'd', localDateTime: '2027-03-14T12:00', timeZone: NYC }),
    ];
    const vcal = parseIcs(calendarIcs({ events, now: NOW }));
    const zones = new Map(children(vcal, 'VTIMEZONE').map((z) => [prop(z, 'TZID')?.value, z]));
    for (const e of events) {
      const tz = zones.get(e.timeZone) as Component;
      expect(toLocal(resolve(tz, e.localDateTime.replace(/[-:]/g, '') + '00'))).toBe(
        toLocal(zonedToInstant(e.localDateTime, e.timeZone)),
      );
    }
  });

  it('writes a zone without daylight saving as one observance', () => {
    const kl = event({ localDateTime: '2027-02-14T09:40', timeZone: 'Asia/Kuala_Lumpur' });
    const vcal = parseIcs(calendarIcs({ events: [kl], now: NOW }));
    const tz = children(vcal, 'VTIMEZONE')[0] as Component;
    expect(tz.children).toHaveLength(1);
    expect(prop(tz.children[0] as Component, 'TZOFFSETTO')?.value).toBe('+0800');
  });

  it('makes a moment at midnight an all-day event', () => {
    const birthday = event({ localDateTime: '2020-06-14T00:00', repeat: { every: 'year' } });
    const vcal = parseIcs(calendarIcs({ events: [birthday], now: NOW }));
    const vevent = children(vcal, 'VEVENT')[0] as Component;
    expect(prop(vevent, 'DTSTART')).toEqual({
      name: 'DTSTART',
      params: { VALUE: 'DATE' },
      value: '20200614',
    });
    expect(prop(vevent, 'DURATION')?.value).toBe('P1D');
    expect(prop(vevent, 'RRULE')?.value).toBe('FREQ=YEARLY');
    expect(children(vcal, 'VTIMEZONE')).toHaveLength(0);
  });

  it('names a feed and asks apps to refresh it', () => {
    const text = calendarIcs({
      events: [event(), event({ uid: 'two' })],
      now: NOW,
      name: 'Winter',
    });
    const vcal = parseIcs(text);
    expect(prop(vcal, 'X-WR-CALNAME')?.value).toBe('Winter');
    expect(prop(vcal, 'REFRESH-INTERVAL')?.value).toBe('PT12H');
    expect(children(vcal, 'VEVENT')).toHaveLength(2);
  });

  it('is the same file for the same input, whatever the machine’s zone', () => {
    const a = calendarIcs({ events: [event({ repeat: { every: 'month' } })], now: NOW });
    expect(a).toContain('DTSTART;TZID=Europe/Copenhagen:20270214T094000');
    expect(a).toContain('TZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200');
  });
});

describe('links', () => {
  it('adds a timed moment to Google Calendar in its own zone', () => {
    const url = new URL(googleCalendarUrl(event()));
    expect(url.origin).toBe('https://calendar.google.com');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Counting down to a week of sun');
    expect(url.searchParams.get('dates')).toBe('20270214T094000/20270214T104000');
    expect(url.searchParams.get('ctz')).toBe(CPH);
    expect(url.searchParams.get('recur')).toBeNull();
  });

  it('gives Google Calendar the repeat rule and the day of an all-day moment', () => {
    const leap = event({ localDateTime: '2024-02-29T00:00', repeat: { every: 'year' } });
    const url = new URL(googleCalendarUrl(leap));
    expect(url.searchParams.get('dates')).toBe('20240229/20240301');
    expect(url.searchParams.get('recur')).toBe(
      'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
    );
  });

  it('ends an hour later on the wall clock when the clocks change within it', () => {
    const url = new URL(googleCalendarUrl(event({ localDateTime: '2027-03-28T01:30' })));
    expect(url.searchParams.get('dates')).toBe('20270328T013000/20270328T033000');
  });

  it('adds the next time to Outlook.com as an instant', () => {
    const url = new URL(outlookCalendarUrl(event(), NOW));
    expect(url.origin).toBe('https://outlook.live.com');
    expect(url.searchParams.get('subject')).toBe('Counting down to a week of sun');
    expect(url.searchParams.get('startdt')).toBe('2027-02-14T08:40:00.000Z');
    expect(url.searchParams.get('enddt')).toBe('2027-02-14T09:40:00.000Z');
    expect(url.searchParams.get('allday')).toBe('false');
    const monthly = event({ localDateTime: '2020-01-31T00:00', repeat: { every: 'month' } });
    const next = new URL(outlookCalendarUrl(monthly, NOW));
    expect(next.searchParams.get('startdt')).toBe('2026-12-31');
    expect(next.searchParams.get('enddt')).toBe('2027-01-01');
    expect(next.searchParams.get('allday')).toBe('true');
  });
});

describe('calendarEvent', () => {
  it('takes a repeating moment from its first time, without the count of years', () => {
    const birthday = sampleEvent({
      id: 'ev-ana',
      localDateTime: '2020-06-14T15:00',
      headline: 'Ana turns {years}',
      eyebrow: 'Since {years} years',
      repeat: { every: 'year', startYear: 2019 },
    });
    const deck = presentDeck(sampleDeck({ events: [birthday] }), DEFAULT_SETTINGS, NOW);
    const shown = deck.events[0];
    if (!shown) throw new Error('no event');
    expect(shown.headline).toBe('Ana turns 8');
    const e = calendarEvent(shown, 'ev-ana@x', 'https://daymark.example/d/winter');
    expect(e).toEqual({
      uid: 'ev-ana@x',
      title: 'Ana turns',
      description: 'Since years\n\nhttps://daymark.example/d/winter',
      url: 'https://daymark.example/d/winter',
      localDateTime: '2020-06-14T15:00',
      timeZone: CPH,
      repeat: { every: 'year', startYear: 2019 },
    });
  });

  it('keeps a one-off moment’s words and time as shown', () => {
    const deck = presentDeck(sampleDeck(), DEFAULT_SETTINGS, NOW);
    const shown = deck.events[0];
    if (!shown) throw new Error('no event');
    const e = calendarEvent(shown, 'u', 'https://daymark.example/d/winter');
    expect(e.title).toBe(shown.headline);
    expect(e.localDateTime).toBe(shown.localDateTime);
    expect(e.repeat).toBeNull();
  });
});
