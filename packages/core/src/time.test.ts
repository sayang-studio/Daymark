// Tests for the countdown math, across zones and daylight saving changes.
import { describe, expect, it } from 'vitest';

import { countdown, openingIndex, zonedToInstant } from './time';

const utc = (iso: string) => Date.parse(iso);

describe('zonedToInstant', () => {
  it('reads winter and summer time in Copenhagen', () => {
    expect(zonedToInstant('2027-01-01T00:00', 'Europe/Copenhagen')).toBe(
      utc('2026-12-31T23:00:00Z'),
    );
    expect(zonedToInstant('2027-07-01T12:00', 'Europe/Copenhagen')).toBe(
      utc('2027-07-01T10:00:00Z'),
    );
  });

  it('reads zones without daylight saving and with half hours', () => {
    expect(zonedToInstant('2026-11-05T17:00', 'Asia/Singapore')).toBe(utc('2026-11-05T09:00:00Z'));
    expect(zonedToInstant('2027-03-01T09:00:30', 'Asia/Kolkata')).toBe(utc('2027-03-01T03:30:30Z'));
    expect(zonedToInstant('2027-03-01T09:00', 'UTC')).toBe(utc('2027-03-01T09:00:00Z'));
  });

  it('moves a time skipped by the spring jump forward by the jump', () => {
    // Copenhagen skips 02:00–03:00 on 28 March 2027; 02:30 becomes 03:30 summer time.
    expect(zonedToInstant('2027-03-28T02:30', 'Europe/Copenhagen')).toBe(
      utc('2027-03-28T01:30:00Z'),
    );
  });

  it('takes the earlier of a time that occurs twice in autumn', () => {
    // 02:30 on 31 October 2027 happens in summer time, then again in winter time.
    expect(zonedToInstant('2027-10-31T02:30', 'Europe/Copenhagen')).toBe(
      utc('2027-10-31T00:30:00Z'),
    );
  });

  it('crosses the date line', () => {
    expect(zonedToInstant('2027-01-01T00:00', 'Pacific/Kiritimati')).toBe(
      utc('2026-12-31T10:00:00Z'),
    );
    expect(zonedToInstant('2027-01-01T00:00', 'Pacific/Pago_Pago')).toBe(
      utc('2027-01-01T11:00:00Z'),
    );
  });

  it('rejects what is not a real time or zone', () => {
    expect(() => zonedToInstant('2027-02-30T10:00', 'UTC')).toThrow(RangeError);
    expect(() => zonedToInstant('2027-01-01 10:00', 'UTC')).toThrow(RangeError);
    expect(() => zonedToInstant('2027-01-01T24:00', 'UTC')).toThrow(RangeError);
    expect(() => zonedToInstant('2027-01-01T10:00', 'Mars/Olympus')).toThrow(RangeError);
  });
});

describe('countdown', () => {
  const target = utc('2027-01-01T00:00:00Z');

  it('splits what is left into days, hours, minutes and seconds', () => {
    expect(countdown(target, utc('2026-12-03T22:47:20Z'))).toEqual({
      arrived: false,
      totalSeconds: 28 * 86_400 + 72 * 60 + 40,
      days: 28,
      hours: 1,
      minutes: 12,
      seconds: 40,
    });
  });

  it('rounds a part second up, so zero means arrived', () => {
    expect(countdown(target, target - 400).seconds).toBe(1);
    expect(countdown(target, target - 400).arrived).toBe(false);
  });

  it('is arrived at and after the moment', () => {
    expect(countdown(target, target)).toMatchObject({ arrived: true, totalSeconds: 0 });
    expect(countdown(target, target + 86_400_000)).toMatchObject({ arrived: true, days: 0 });
  });
});

describe('openingIndex', () => {
  const now = utc('2026-12-04T12:00:00Z');
  const past = utc('2026-11-20T14:00:00Z');
  const older = utc('2026-06-01T00:00:00Z');
  const soon = utc('2027-01-01T00:00:00Z');
  const later = utc('2027-02-14T08:40:00Z');

  it('opens on the next event to come, whatever the display order', () => {
    expect(openingIndex([past, soon, later], now)).toBe(1);
    expect(openingIndex([later, past, soon], now)).toBe(2);
  });

  it('opens on the most recent event when all have passed', () => {
    expect(openingIndex([older, past], now)).toBe(1);
    expect(openingIndex([past, older], now)).toBe(0);
  });

  it('counts an event at this very moment as passed', () => {
    expect(openingIndex([now, later], now)).toBe(1);
    expect(openingIndex([now], now)).toBe(0);
  });

  it('is -1 for a deck without events', () => {
    expect(openingIndex([], now)).toBe(-1);
  });
});
