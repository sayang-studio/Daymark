// Tests for a moment's programme for the day.
import { describe, expect, it } from 'vitest';

import { presentDeck } from './deck';
import { sampleDeck, sampleEvent } from './fixtures';
import {
  dateAfter,
  eventProgramme,
  isOnTheDay,
  programmeDay,
  programmeState,
  type Programme,
} from './programme';
import { calendarIcs, programmeCalendar } from './calendar';
import { nextReminder, reminderMessage, remindersBetween } from './reminders';
import { coverDeck } from './reveal';
import { DEFAULT_SETTINGS, EventSchema, ProgrammeSchema } from './schema';
import { zonedToInstant } from './time';

const CPH = 'Europe/Copenhagen';
const at = (local: string, zone = CPH) => zonedToInstant(local, zone);
const HOUR = 3_600_000;

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing in the test data');
  return value;
}

const programme: Programme = {
  items: [
    { id: 'dinner', time: '18:00', title: 'Dinner', place: 'The long table' },
    { id: 'ceremony', time: '14:00', title: 'Ceremony', place: 'Linden Chapel', remind: true },
    { id: 'dance', time: '21:30', title: 'First dance', text: 'Bring your shoes' },
  ],
};

describe('programmeDay', () => {
  it('lays the items on the moment’s day in time order, in its zone', () => {
    const day = programmeDay('2027-06-12', CPH, programme);
    expect(day.items.map((i) => i.id)).toEqual(['ceremony', 'dinner', 'dance']);
    expect(day.items[0]?.instant).toBe(at('2027-06-12T14:00'));
    expect(day.start).toBe(at('2027-06-12T00:00'));
    expect(day.end).toBe(at('2027-06-13T00:00'));
  });

  it('starts from the owner’s time when there is one', () => {
    expect(programmeDay('2027-06-12', CPH, { ...programme, from: '12:00' }).start).toBe(
      at('2027-06-12T12:00'),
    );
  });

  it('keeps the wall-clock times across a spring-forward night', () => {
    // 28 March 2027: Copenhagen's clocks jump from 02:00 to 03:00, so the day has 23 hours.
    const day = programmeDay('2027-03-28', CPH, {
      items: [
        { id: 'a', time: '01:30', title: 'Before' },
        { id: 'b', time: '02:30', title: 'Skipped' },
        { id: 'c', time: '04:00', title: 'After' },
      ],
    });
    expect(day.end - day.start).toBe(23 * HOUR);
    expect((day.items[2]?.instant ?? 0) - (day.items[0]?.instant ?? 0)).toBe(1.5 * HOUR);
    // A time the jump skips moves forward by it, as everywhere else.
    expect(day.items[1]?.instant).toBe(at('2027-03-28T03:30'));
  });

  it('gives a fall-back day its 25 hours', () => {
    const day = programmeDay('2026-10-25', CPH, {
      items: [{ id: 'a', time: '23:00', title: 'X' }],
    });
    expect(day.end - day.start).toBe(25 * HOUR);
    expect(day.items[0]?.instant).toBe(Date.UTC(2026, 9, 25, 22, 0));
  });

  it('reads the day in the moment’s zone, not the viewer’s', () => {
    const day = programmeDay('2027-01-01', 'Pacific/Auckland', {
      items: [{ id: 'a', time: '09:00', title: 'Swim' }],
    });
    expect(day.items[0]?.instant).toBe(Date.UTC(2026, 11, 31, 20, 0));
    expect(day.start).toBe(Date.UTC(2026, 11, 31, 11, 0));
  });

  it('knows the date after the last of a month and a leap day', () => {
    expect(dateAfter('2027-12-31')).toBe('2028-01-01');
    expect(dateAfter('2028-02-28')).toBe('2028-02-29');
  });
});

describe('programmeState', () => {
  const day = programmeDay('2027-06-12', CPH, { ...programme, from: '08:00' });

  it('is off before the start and after the day', () => {
    expect(programmeState(day, at('2027-06-12T07:59')).on).toBe(false);
    expect(programmeState(day, at('2027-06-12T08:00')).on).toBe(true);
    expect(programmeState(day, at('2027-06-12T23:59')).on).toBe(true);
    expect(programmeState(day, at('2027-06-13T00:00')).on).toBe(false);
  });

  it('names the item happening and the next one', () => {
    expect(programmeState(day, at('2027-06-12T09:00'))).toEqual({ on: true, current: -1, next: 0 });
    expect(programmeState(day, at('2027-06-12T14:00'))).toEqual({ on: true, current: 0, next: 1 });
    expect(programmeState(day, at('2027-06-12T19:00'))).toEqual({ on: true, current: 1, next: 2 });
    expect(programmeState(day, at('2027-06-12T22:00'))).toEqual({ on: true, current: 2, next: -1 });
  });

  it('is never on without items', () => {
    const empty = programmeDay('2027-06-12', CPH, { items: [] });
    expect(programmeState(empty, at('2027-06-12T12:00')).on).toBe(false);
  });
});

describe('eventProgramme and isOnTheDay', () => {
  const wedding = sampleEvent({
    localDateTime: '2027-06-12T14:00',
    timeZone: CPH,
    programme,
  });

  it('is on only during the moment’s day', () => {
    expect(isOnTheDay(wedding, at('2027-06-11T23:59'))).toBe(false);
    expect(isOnTheDay(wedding, at('2027-06-12T00:00'))).toBe(true);
    expect(isOnTheDay(wedding, at('2027-06-12T20:00'))).toBe(true);
    expect(isOnTheDay(wedding, at('2027-06-13T00:00'))).toBe(false);
  });

  it('has nothing for a moment without items', () => {
    expect(eventProgramme(sampleEvent({ programme: { items: [] } }), 0)).toBeNull();
    expect(eventProgramme(sampleEvent(), 0)).toBeNull();
  });

  it('comes round with a repeating moment’s day', () => {
    const birthday = sampleEvent({
      localDateTime: '2020-08-03T10:00',
      timeZone: CPH,
      repeat: { every: 'year' },
      programme: { items: [{ id: 'cake', time: '15:00', title: 'Cake' }] },
    });
    const day = eventProgramme(birthday, at('2027-08-03T09:00'));
    expect(day?.items[0]?.instant).toBe(at('2027-08-03T15:00'));
    expect(isOnTheDay(birthday, at('2027-08-03T09:00'))).toBe(true);
    // The day after, it lays the items on next year's day and is off.
    expect(eventProgramme(birthday, at('2027-08-04T09:00'))?.date).toBe('2028-08-03');
    expect(isOnTheDay(birthday, at('2027-08-04T09:00'))).toBe(false);
  });
});

describe('ProgrammeSchema', () => {
  it('takes items with a time, a title and optional words', () => {
    expect(ProgrammeSchema.safeParse(programme).success).toBe(true);
    expect(EventSchema.safeParse({ ...sampleEvent(), programme }).success).toBe(true);
  });

  it('refuses a time that isn’t one, an empty title and twice the same id', () => {
    const item = { id: 'a', time: '14:00', title: 'Ceremony' };
    expect(ProgrammeSchema.safeParse({ items: [{ ...item, time: '24:00' }] }).success).toBe(false);
    expect(ProgrammeSchema.safeParse({ items: [{ ...item, time: '9:00' }] }).success).toBe(false);
    expect(ProgrammeSchema.safeParse({ items: [{ ...item, title: ' ' }] }).success).toBe(false);
    expect(ProgrammeSchema.safeParse({ items: [item, item] }).success).toBe(false);
    expect(ProgrammeSchema.safeParse({ from: '7:00', items: [] }).success).toBe(false);
  });
});

describe('presentDeck on the day', () => {
  const deck = sampleDeck({
    order: 'chronological',
    events: [
      sampleEvent({
        id: 'e1',
        headline: 'The wedding',
        localDateTime: '2027-06-12T14:00',
        programme,
      }),
      sampleEvent({ id: 'e2', headline: 'Honeymoon', localDateTime: '2027-06-20T08:00' }),
    ],
  });

  it('carries the programme with its instants', () => {
    const shown = presentDeck(deck, DEFAULT_SETTINGS, at('2027-05-01T12:00'));
    const wedding = shown.events[0];
    expect(wedding?.programme?.items.map((i) => [i.title, i.time])).toEqual([
      ['Ceremony', '14:00'],
      ['Dinner', '18:00'],
      ['First dance', '21:30'],
    ]);
    expect(wedding?.programme?.from).toBe('00:00');
    expect(wedding?.programme?.items[1]?.place).toBe('The long table');
    expect(shown.events[1]?.programme).toBeNull();
  });

  it('opens on the moment on its day, even once its own time has passed', () => {
    const opened = (local: string) => {
      const shown = presentDeck(deck, DEFAULT_SETTINGS, at(local));
      return shown.events[shown.opening]?.id;
    };
    expect(opened('2027-06-12T20:00')).toBe('e1');
    // The next morning the day is over, and the deck opens on what comes next.
    expect(opened('2027-06-13T09:00')).toBe('e2');
  });

  it('shows nothing of the programme for a covered moment', () => {
    const covered = sampleDeck({
      events: [
        sampleEvent({
          localDateTime: '2027-06-12T14:00',
          reveal: { localDateTime: '2027-06-12T20:00', timeZone: CPH },
          programme,
        }),
      ],
    });
    const shown = presentDeck(covered, DEFAULT_SETTINGS, at('2027-06-12T15:00'));
    expect(shown.events[0]?.covered).toBe(true);
    expect(shown.events[0]?.programme).toBeNull();
    expect(JSON.stringify(shown)).not.toContain('Ceremony');
    // A viewer-role member's copy drops it too.
    expect(coverDeck(covered, at('2027-06-12T15:00')).events[0]?.programme).toBeUndefined();
    // Once open, the rest of its day shows the programme.
    expect(
      presentDeck(covered, DEFAULT_SETTINGS, at('2027-06-12T20:00')).events[0]?.programme,
    ).not.toBeNull();
  });

  it('leaves the programme off a memory', () => {
    const past = sampleDeck({
      afterDay: 'memories',
      events: [sampleEvent({ localDateTime: '2027-06-12T14:00', programme })],
    });
    const shown = presentDeck(past, DEFAULT_SETTINGS, at('2027-07-01T12:00'));
    expect(shown.events[0]?.memory).not.toBeNull();
    expect(shown.events[0]?.programme).toBeNull();
  });
});

describe('reminders of an item', () => {
  const wedding = sampleEvent({
    id: 'e1',
    headline: 'The wedding',
    localDateTime: '2027-06-12T14:00',
    timeZone: CPH,
    programme,
  });

  it('go out shortly before each marked item, for people who chose “On the day”', () => {
    const due = remindersBetween(
      [wedding],
      ['today'],
      '09:00',
      at('2027-06-12T00:00'),
      at('2027-06-12T13:50'),
    );
    expect(due.map((d) => [d.item?.title ?? null, d.instant])).toEqual([
      [null, at('2027-06-12T09:00')],
      ['Ceremony', at('2027-06-12T13:45')],
    ]);
    const message = reminderMessage(must(due[1]), 'Linden summer');
    expect(message).toEqual({
      title: 'In 15 minutes: Ceremony',
      body: '14:00 · Linden Chapel · The wedding · Linden summer',
    });
    expect(nextReminder([wedding], ['today'], '09:00', at('2027-06-12T10:00'))).toBe(
      at('2027-06-12T13:45'),
    );
  });

  it('skip an item that has begun by the time a paused server catches up', () => {
    const late = remindersBetween(
      [wedding],
      ['today'],
      '09:00',
      at('2027-06-12T13:00'),
      at('2027-06-12T14:05'),
    );
    expect(late.filter((d) => d.item)).toEqual([]);
  });

  it('stay away from people who chose only days before', () => {
    const due = remindersBetween(
      [wedding],
      ['day'],
      '09:00',
      at('2027-06-12T00:00'),
      at('2027-06-13T00:00'),
    );
    expect(due).toEqual([]);
  });

  it('keep a surprise one', () => {
    const due = remindersBetween(
      [wedding],
      ['today'],
      '09:00',
      at('2027-06-12T13:00'),
      at('2027-06-12T13:50'),
    );
    expect(reminderMessage(must(due[0]), 'Linden summer', true).title).toBe('Today: a surprise');
  });
});

describe('a programme in the calendar', () => {
  const deck = sampleDeck({
    events: [
      sampleEvent({
        id: 'e1',
        headline: 'The wedding',
        localDateTime: '2027-06-12T14:00',
        programme,
      }),
    ],
  });

  it('puts each item in as an event of its own, with its place', () => {
    const [event] = presentDeck(deck, DEFAULT_SETTINGS, at('2027-05-01T12:00')).events;
    const items = programmeCalendar(must(event), 'e1@example.test', 'https://example.test/d/x');
    expect(items.map((i) => [i.uid, i.localDateTime])).toEqual([
      ['ceremony.e1@example.test', '2027-06-12T14:00'],
      ['dinner.e1@example.test', '2027-06-12T18:00'],
      ['dance.e1@example.test', '2027-06-12T21:30'],
    ]);
    const ics = calendarIcs({ events: items, now: at('2027-05-01T12:00') });
    expect(ics).toContain('DTSTART;TZID=Europe/Copenhagen:20270612T140000');
    expect(ics).toContain('LOCATION:Linden Chapel');
    expect(ics).toContain('BEGIN:VTIMEZONE');
  });

  it('keeps an item at midnight a time, not a whole day', () => {
    const late = sampleDeck({
      events: [
        sampleEvent({
          id: 'e1',
          localDateTime: '2027-12-31T20:00',
          programme: { items: [{ id: 'm', time: '00:00', title: 'Brunch prep' }] },
        }),
      ],
    });
    const [event] = presentDeck(late, DEFAULT_SETTINGS, at('2027-05-01T12:00')).events;
    const ics = calendarIcs({
      events: programmeCalendar(must(event), 'u', 'https://example.test'),
      now: 0,
    });
    expect(ics).toContain('DTSTART;TZID=Europe/Copenhagen:20271231T000000');
  });

  it('repeats with a repeating moment, from its first day', () => {
    const birthday = sampleDeck({
      events: [
        sampleEvent({
          id: 'b',
          localDateTime: '2020-08-03T10:00',
          repeat: { every: 'year' },
          programme: { items: [{ id: 'cake', time: '15:00', title: 'Cake' }] },
        }),
      ],
    });
    const [event] = presentDeck(birthday, DEFAULT_SETTINGS, at('2027-05-01T12:00')).events;
    const [cake] = programmeCalendar(must(event), 'u', 'https://example.test');
    expect(cake?.localDateTime).toBe('2020-08-03T15:00');
    expect(cake?.repeat).toEqual({ every: 'year', startYear: undefined });
  });
});
