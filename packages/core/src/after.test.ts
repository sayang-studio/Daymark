// Tests for what happens after a moment's day.
import { describe, expect, it } from 'vitest';

import {
  afterDayShow,
  canArchive,
  dayOver,
  daysSince,
  hasArrived,
  isPast,
  memoryYears,
  momentYear,
} from './after';
import { displayOrder, presentDeck } from './deck';
import { coverDeck } from './reveal';
import { sampleDeck, sampleEvent } from './fixtures';
import { DEFAULT_SETTINGS } from './schema';
import { zonedToInstant } from './time';

const at = (local: string, zone = 'Europe/Copenhagen') => zonedToInstant(local, zone);

describe('memoryYears', () => {
  it('counts the memories a year in review would hold, newest year first', () => {
    const now = at('2027-01-10T12:00');
    const on = (localDateTime: string, more = {}) =>
      sampleEvent({ localDateTime, timeZone: 'Europe/Copenhagen', ...more });
    const owned = sampleDeck({
      afterDay: 'memories',
      events: [
        on('2026-06-01T10:00'),
        on('2026-07-01T10:00'),
        on('2021-05-05T10:00'),
        on('2026-08-01T10:00', { visible: false }),
        on('2027-03-01T10:00'),
      ],
    });
    // Without memories turned on, only a moment with one of its own is a memory.
    const kept = sampleDeck({ afterDay: 'keep', events: [on('2023-02-02T10:00')] });
    expect(memoryYears([owned, kept], now)).toEqual([
      { year: 2026, count: 2 },
      { year: 2021, count: 1 },
    ]);
    expect(memoryYears([], now)).toEqual([]);
    // A deck made from the year's memories holds the same ones again: each counts once.
    const review = sampleDeck({ afterDay: 'memories', events: owned.events.slice(0, 2) });
    expect(memoryYears([owned, review], now)[0]).toEqual({ year: 2026, count: 2 });
    // A deck holds a hundred moments, so a fuller year fills one and no more.
    const many = sampleDeck({
      afterDay: 'memories',
      events: Array.from({ length: 120 }, (_, i) =>
        on('2020-01-01T10:00', { headline: `Day ${String(i)}` }),
      ),
    });
    expect(memoryYears([many], now)).toEqual([{ year: 2020, count: 100 }]);
  });
});

describe('dayOver and isPast', () => {
  const trip = sampleEvent({ localDateTime: '2026-10-25T08:00', timeZone: 'Europe/Copenhagen' });

  it('ends a moment’s day at the next midnight in its own zone', () => {
    // 25 October 2026 is the night Copenhagen leaves summer time: the day is 25 hours long.
    expect(dayOver(trip)).toBe(at('2026-10-26T00:00'));
    expect(isPast(trip, at('2026-10-25T23:59'))).toBe(false);
    expect(isPast(trip, at('2026-10-26T00:00'))).toBe(true);
  });

  it('reads the day in the moment’s zone, not the viewer’s', () => {
    const tokyo = sampleEvent({ localDateTime: '2026-05-01T20:00', timeZone: 'Asia/Tokyo' });
    expect(dayOver(tokyo)).toBe(at('2026-05-02T00:00', 'Asia/Tokyo'));
    expect(isPast(tokyo, at('2026-05-01T17:30', 'Europe/Copenhagen'))).toBe(true);
  });

  it('never ends the day of a repeating moment', () => {
    const birthday = sampleEvent({ localDateTime: '2020-03-02T09:00', repeat: { every: 'year' } });
    expect(dayOver(birthday)).toBeNull();
    expect(isPast(birthday, at('2026-12-05T12:00'))).toBe(false);
    expect(hasArrived(birthday, at('2026-12-05T12:00'))).toBe(false);
  });
});

describe('daysSince', () => {
  it('counts calendar days in the moment’s zone', () => {
    const trip = sampleEvent({ localDateTime: '2026-10-25T23:30', timeZone: 'Europe/Copenhagen' });
    expect(daysSince(trip, at('2026-10-26T00:10'))).toBe(1);
    expect(daysSince(trip, at('2026-12-04T09:00'))).toBe(40);
  });

  it('counts across a daylight saving change in spring', () => {
    const party = sampleEvent({ localDateTime: '2026-03-28T22:00', timeZone: 'Europe/Copenhagen' });
    expect(daysSince(party, at('2026-03-30T00:30'))).toBe(2);
  });
});

describe('canArchive', () => {
  const now = at('2026-12-05T12:00');
  it('needs every moment arrived', () => {
    const past = sampleEvent({ localDateTime: '2026-11-20T15:00' });
    const soon = sampleEvent({ id: 'ev-soon', localDateTime: '2027-01-01T00:00' });
    expect(canArchive({ events: [past] }, now)).toBe(true);
    expect(canArchive({ events: [past, soon] }, now)).toBe(false);
    expect(canArchive({ events: [] }, now)).toBe(false);
    const yearly = sampleEvent({
      id: 'ev-y',
      localDateTime: '2020-01-01T00:00',
      repeat: { every: 'year' },
    });
    expect(canArchive({ events: [past, yearly] }, now)).toBe(false);
  });
});

describe('after the day in a deck', () => {
  const now = at('2026-12-05T12:00');
  const deck = sampleDeck({
    events: [
      sampleEvent({ id: 'ev-old', localDateTime: '2026-10-25T08:00', headline: 'Lift off' }),
      sampleEvent({ id: 'ev-next', localDateTime: '2027-01-01T00:00' }),
      sampleEvent({
        id: 'ev-flat',
        localDateTime: '2026-11-20T15:00',
        memory: {
          note: 'Keys at last',
          images: [{ id: 'img-keys', source: { kind: 'upload', key: 'u/1/keys.jpg' } }],
        },
      }),
      sampleEvent({ id: 'ev-today', localDateTime: '2026-12-05T09:00' }),
    ],
  });
  const ids = (d: typeof deck) => displayOrder(d, now).map((e) => e.id);

  it('keeps past moments after the upcoming ones, newest first', () => {
    expect(ids(deck)).toEqual(['ev-today', 'ev-next', 'ev-flat', 'ev-old']);
  });

  it('hides them, but not a moment whose day is still going', () => {
    expect(ids({ ...deck, afterDay: 'hide' })).toEqual(['ev-today', 'ev-next']);
  });

  it('leaves a manual deck in its owner’s order', () => {
    expect(ids({ ...deck, order: 'manual' })).toEqual(['ev-old', 'ev-next', 'ev-flat', 'ev-today']);
  });

  it('shows a moment made a memory as one, even when the deck keeps the others', () => {
    const shown = presentDeck(deck, DEFAULT_SETTINGS, now);
    const flat = shown.events.find((e) => e.id === 'ev-flat');
    expect(flat?.memory).toEqual({ days: 15, note: 'Keys at last', photos: 1 });
    expect(flat?.images.map((i) => i.source)).toEqual([{ kind: 'upload', key: 'u/1/keys.jpg' }]);
    expect(shown.events.find((e) => e.id === 'ev-old')?.memory).toBeNull();
    expect(shown.events.find((e) => e.id === 'ev-today')?.memory).toBeNull();
    // The deck still opens on what is to come.
    expect(shown.events[shown.opening]?.id).toBe('ev-next');
  });

  it('shows every past moment as a memory when the deck asks, with its own photos', () => {
    const shown = presentDeck({ ...deck, afterDay: 'memories' }, DEFAULT_SETTINGS, now);
    const old = shown.events.find((e) => e.id === 'ev-old');
    expect(old?.memory).toEqual({ days: 41, note: '', photos: 0 });
    expect(old?.images).toHaveLength(1);
  });

  it('leaves out album photos from a source the admin turned off', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      imageSources: { uploads: false, library: true, urls: true },
    };
    const flat = presentDeck(deck, settings, now).events.find((e) => e.id === 'ev-flat');
    expect(flat?.memory?.photos).toBe(0);
    expect(flat?.images).toEqual([]);
  });

  it('says what shows', () => {
    const old = deck.events[0];
    if (!old) throw new Error('fixture');
    expect(afterDayShow(old, 'keep', now)).toBe('moment');
    expect(afterDayShow(old, 'memories', now)).toBe('memory');
    expect(afterDayShow(old, 'hide', now)).toBe('hidden');
    expect(momentYear(old)).toBe(2026);
  });
});

describe('a memory of a moment still covered (M25)', () => {
  const now = at('2026-12-05T12:00');
  const secret = sampleEvent({
    id: 'ev-secret',
    localDateTime: '2026-11-20T15:00',
    headline: 'Proposal on the pier',
    reveal: { localDateTime: '2026-12-24T18:00', timeZone: 'Europe/Copenhagen' },
    memory: {
      note: 'She said yes',
      images: [{ id: 'img-pier', source: { kind: 'upload', key: 'u/1/pier.jpg' } }],
    },
  });
  const deck = sampleDeck({ events: [secret], afterDay: 'memories' });

  it('stays a cover for visitors, in every after-the-day choice', () => {
    for (const afterDay of ['keep', 'hide', 'memories'] as const) {
      const [shown] = presentDeck({ ...deck, afterDay }, DEFAULT_SETTINGS, now).events;
      expect(shown).toMatchObject({ covered: true, memory: null, images: [], arrivalText: '' });
      expect(JSON.stringify(shown)).not.toMatch(/She said yes|pier|Proposal/);
    }
    expect(afterDayShow(secret, 'memories', now)).toBe('moment');
  });

  it('reaches a viewer-role member without its note or album', () => {
    const [covered] = coverDeck(deck, now).events;
    expect(covered?.memory).toBeUndefined();
    expect(JSON.stringify(covered)).not.toMatch(/She said yes|pier/);
  });

  it('shows as a memory once it is revealed', () => {
    const later = at('2026-12-25T12:00');
    expect(afterDayShow(secret, 'keep', later)).toBe('memory');
    expect(presentDeck(deck, DEFAULT_SETTINGS, later).events[0]?.memory?.note).toBe('She said yes');
  });
});
