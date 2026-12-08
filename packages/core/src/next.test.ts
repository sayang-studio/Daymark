// Tests for the next moment and the ones that arrived.
import { describe, expect, it } from 'vitest';

import { arrivedBetween, nextMoment } from './next';
import type { DeckEvent } from './schema';
import { zonedToInstant } from './time';

const zone = 'Europe/Copenhagen';
const at = (local: string, z = zone) => zonedToInstant(local, z);
const event = (id: string, localDateTime: string, extra: Partial<DeckEvent> = {}): DeckEvent => ({
  id,
  localDateTime,
  timeZone: zone,
  headline: `Moment ${id}`,
  visible: true,
  images: [],
  ...extra,
});

describe('nextMoment', () => {
  const events = [
    event('b', '2027-03-14T19:00'),
    event('a', '2027-02-01T09:00'),
    event('hidden', '2027-01-15T09:00', { visible: false }),
    event('past', '2026-12-01T09:00'),
  ];

  it('is the soonest visible moment still to come', () => {
    const next = nextMoment({ events }, at('2027-01-10T00:00'));
    expect(next).toMatchObject({
      id: 'a',
      headline: 'Moment a',
      localDateTime: '2027-02-01T09:00',
    });
    expect(next?.instant).toBe(at('2027-02-01T09:00'));
  });

  it('moves on once a moment’s time has come, and is null when nothing is left', () => {
    expect(nextMoment({ events }, at('2027-02-01T09:00'))?.id).toBe('b');
    expect(nextMoment({ events }, at('2027-03-14T19:00'))).toBeNull();
    expect(nextMoment({ events: [] }, 0)).toBeNull();
  });

  it('takes a repeating moment’s next time, with its years filled in', () => {
    const birthday = event('bd', '1990-06-01T10:00', {
      headline: 'Ana turns {years}',
      repeat: { every: 'year', startYear: 1990 },
    });
    // On the day, after the time: next year's.
    const next = nextMoment({ events: [birthday] }, at('2027-06-01T12:00'));
    expect(next).toMatchObject({ localDateTime: '2028-06-01T10:00', headline: 'Ana turns 38' });
    expect(nextMoment({ events: [birthday] }, at('2027-05-31T12:00'))?.headline).toBe(
      'Ana turns 37',
    );
  });

  it('counts across a daylight saving change in the moment’s own zone', () => {
    const spring = event('s', '2027-03-28T12:00', { timeZone: 'Europe/Copenhagen' });
    const next = nextMoment({ events: [spring] }, at('2027-03-27T12:00'));
    // 23 hours: the clocks go forward that night.
    expect((next?.instant ?? 0) - at('2027-03-27T12:00')).toBe(23 * 3_600_000);
  });
});

describe('arrivedBetween', () => {
  it('lists visible moments whose time came in the stretch, oldest first', () => {
    const events = [
      event('late', '2027-01-01T10:05'),
      event('early', '2027-01-01T10:01'),
      event('edge', '2027-01-01T10:00'),
      event('hidden', '2027-01-01T10:02', { visible: false }),
      event('after', '2027-01-01T10:11'),
    ];
    const got = arrivedBetween({ events }, at('2027-01-01T10:00'), at('2027-01-01T10:10'));
    expect(got.map((m) => m.id)).toEqual(['early', 'late']);
  });

  it('catches a repeating moment’s time, but not its next one', () => {
    const monthly = event('m', '2026-01-15T08:00', { repeat: { every: 'month' } });
    expect(
      arrivedBetween({ events: [monthly] }, at('2027-02-15T07:59'), at('2027-02-15T08:00')).map(
        (m) => m.localDateTime,
      ),
    ).toEqual(['2027-02-15T08:00']);
    expect(
      arrivedBetween({ events: [monthly] }, at('2027-02-15T08:00'), at('2027-02-16T08:00')),
    ).toEqual([]);
  });

  it('works the same whatever zone the server runs in', () => {
    const tokyo = event('t', '2027-01-01T00:00', { timeZone: 'Asia/Tokyo' });
    const instant = at('2027-01-01T00:00', 'Asia/Tokyo');
    expect(arrivedBetween({ events: [tokyo] }, instant - 1, instant)).toHaveLength(1);
  });
});
