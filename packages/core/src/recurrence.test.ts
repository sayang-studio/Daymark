// Tests for repeating moments.
import { describe, expect, it } from 'vitest';

import { fillYears, nthTime, occurrence, startYearProblem } from './recurrence';
import { RepeatSchema } from './schema';
import { zonedToInstant } from './time';

const utc = (iso: string) => Date.parse(iso);
const CPH = 'Europe/Copenhagen';
const NYC = 'America/New_York';

describe('nthTime', () => {
  it('counts years and months on from the first time', () => {
    expect(nthTime('2020-06-14T00:00', 'year', 0)).toBe('2020-06-14T00:00');
    expect(nthTime('2020-06-14T00:00', 'year', 7)).toBe('2027-06-14T00:00');
    expect(nthTime('2026-11-15T09:30:15', 'month', 3)).toBe('2027-02-15T09:30:15');
  });

  it('puts 29 February on the 28th in common years and back on the 29th in leap years', () => {
    expect(nthTime('2024-02-29T08:00', 'year', 1)).toBe('2025-02-28T08:00');
    expect(nthTime('2024-02-29T08:00', 'year', 3)).toBe('2027-02-28T08:00');
    expect(nthTime('2024-02-29T08:00', 'year', 4)).toBe('2028-02-29T08:00');
  });

  it('puts the 31st on the last day of shorter months, without drifting', () => {
    const first = '2027-01-31T18:00';
    expect([1, 2, 3, 4, 5].map((k) => nthTime(first, 'month', k))).toEqual([
      '2027-02-28T18:00',
      '2027-03-31T18:00',
      '2027-04-30T18:00',
      '2027-05-31T18:00',
      '2027-06-30T18:00',
    ]);
    expect(nthTime('2027-12-31T18:00', 'month', 2)).toBe('2028-02-29T18:00');
  });
});

describe('occurrence', () => {
  const birthday = {
    localDateTime: '2020-06-14T00:00',
    timeZone: CPH,
    repeat: { every: 'year' as const, startYear: 1996 },
  };

  it('keeps a moment that happens once as it is, before and after', () => {
    const once = { localDateTime: '2027-01-01T00:00', timeZone: CPH };
    const at = zonedToInstant('2027-01-01T00:00', CPH);
    expect(occurrence(once, utc('2026-12-05T12:00:00Z'))).toEqual({
      localDateTime: '2027-01-01T00:00',
      instant: at,
      until: null,
      years: null,
    });
    expect(occurrence(once, utc('2027-03-01T12:00:00Z')).instant).toBe(at);
  });

  it('counts a yearly birthday in the past to its next time', () => {
    const at = occurrence(birthday, utc('2026-12-05T12:00:00Z'));
    expect(at.localDateTime).toBe('2027-06-14T00:00');
    expect(at.instant).toBe(utc('2027-06-13T22:00:00Z'));
    expect(at.years).toBe(31);
  });

  it('counts to the first time before it has happened', () => {
    const later = { ...birthday, localDateTime: '2030-06-14T00:00' };
    expect(occurrence(later, utc('2026-12-05T12:00:00Z')).localDateTime).toBe('2030-06-14T00:00');
  });

  it('shows the arrival for the rest of the day, then the next year', () => {
    // 14 June 2027 in Copenhagen runs from 22:00 UTC on the 13th to 22:00 UTC on the 14th.
    const morning = occurrence(birthday, utc('2027-06-14T08:00:00Z'));
    expect(morning.localDateTime).toBe('2027-06-14T00:00');
    expect(morning.instant).toBeLessThan(utc('2027-06-14T08:00:00Z'));
    expect(morning.until).toBe(utc('2027-06-14T22:00:00Z'));
    expect(morning.years).toBe(31);
    const lastSecond = occurrence(birthday, utc('2027-06-14T21:59:59Z'));
    expect(lastSecond.localDateTime).toBe('2027-06-14T00:00');
    const after = occurrence(birthday, utc('2027-06-14T22:00:00Z'));
    expect(after.localDateTime).toBe('2028-06-14T00:00');
    expect(after.years).toBe(32);
  });

  it('starts the arrival at the moment’s own time, not at midnight', () => {
    const dinner = {
      localDateTime: '2026-03-10T19:00',
      timeZone: CPH,
      repeat: { every: 'month' as const },
    };
    const before = occurrence(dinner, utc('2027-03-10T17:00:00Z'));
    expect(before.localDateTime).toBe('2027-03-10T19:00');
    expect(before.instant).toBe(utc('2027-03-10T18:00:00Z'));
    expect(before.instant).toBeGreaterThan(utc('2027-03-10T17:00:00Z'));
    expect(occurrence(dinner, utc('2027-03-10T23:30:00Z')).localDateTime).toBe('2027-04-10T19:00');
  });

  it('celebrates 29 February on the 28th in a common year', () => {
    const leap = {
      localDateTime: '2024-02-29T00:00',
      timeZone: CPH,
      repeat: { every: 'year' as const },
    };
    expect(occurrence(leap, utc('2026-12-05T12:00:00Z')).localDateTime).toBe('2027-02-28T00:00');
    expect(occurrence(leap, utc('2027-03-01T12:00:00Z')).localDateTime).toBe('2028-02-29T00:00');
  });

  it('moves a monthly 31st to the end of each shorter month', () => {
    const rent = {
      localDateTime: '2027-01-31T12:00',
      timeZone: NYC,
      repeat: { every: 'month' as const },
    };
    expect(occurrence(rent, utc('2027-02-10T12:00:00Z')).localDateTime).toBe('2027-02-28T12:00');
    expect(occurrence(rent, utc('2027-04-05T12:00:00Z')).localDateTime).toBe('2027-04-30T12:00');
  });

  it('keeps the wall-clock time across daylight saving changes in Copenhagen', () => {
    const coffee = {
      localDateTime: '2027-01-27T09:00',
      timeZone: CPH,
      repeat: { every: 'month' as const },
    };
    // Winter: UTC+1; after 28 March: UTC+2; after 31 October: UTC+1 again.
    expect(occurrence(coffee, utc('2027-02-01T00:00:00Z')).instant).toBe(
      utc('2027-02-27T08:00:00Z'),
    );
    expect(occurrence(coffee, utc('2027-04-01T00:00:00Z')).instant).toBe(
      utc('2027-04-27T07:00:00Z'),
    );
    expect(occurrence(coffee, utc('2027-11-01T00:00:00Z')).instant).toBe(
      utc('2027-11-27T08:00:00Z'),
    );
  });

  it('keeps the wall-clock time across daylight saving changes in New York', () => {
    const show = {
      localDateTime: '2026-03-14T20:00',
      timeZone: NYC,
      repeat: { every: 'year' as const },
    };
    // 14 March 2027 is the spring change itself; 20:00 is after it, so UTC−4.
    expect(occurrence(show, utc('2026-12-05T12:00:00Z')).instant).toBe(utc('2027-03-15T00:00:00Z'));
    const early = {
      localDateTime: '2026-11-07T08:00',
      timeZone: NYC,
      repeat: { every: 'month' as const },
    };
    expect(occurrence(early, utc('2026-11-08T12:00:00Z')).instant).toBe(
      utc('2026-12-07T13:00:00Z'),
    );
  });

  it('moves a time skipped by the spring jump forward, as a one-off moment would', () => {
    const late = {
      localDateTime: '2026-03-28T02:30',
      timeZone: CPH,
      repeat: { every: 'year' as const },
    };
    // 2027-03-28 skips 02:00–03:00 in Copenhagen.
    const at = occurrence(late, utc('2026-12-05T12:00:00Z'));
    expect(at.localDateTime).toBe('2027-03-28T02:30');
    expect(at.instant).toBe(utc('2027-03-28T01:30:00Z'));
  });

  it('ends the arrival day at the local midnight on a day that is 23 or 25 hours long', () => {
    const spring = {
      localDateTime: '2026-03-28T00:00',
      timeZone: CPH,
      repeat: { every: 'year' as const },
    };
    const day = occurrence(spring, utc('2027-03-28T10:00:00Z'));
    expect((day.until ?? 0) - day.instant).toBe(23 * 3_600_000);
    const autumn = {
      localDateTime: '2026-11-01T00:00',
      timeZone: NYC,
      repeat: { every: 'year' as const },
    };
    const fall = occurrence(autumn, utc('2026-11-01T12:00:00Z'));
    expect((fall.until ?? 0) - fall.instant).toBe(25 * 3_600_000);
  });

  it('finds the right time far from the first, and in a zone ahead of UTC', () => {
    const far = {
      localDateTime: '1990-01-01T00:00',
      timeZone: 'Pacific/Kiritimati',
      repeat: { every: 'month' as const },
    };
    // New Year in Kiritimati (UTC+14) is 10:00 UTC on 31 December: counting before, arrived after.
    const before = occurrence(far, utc('2026-12-31T09:30:00Z'));
    expect(before.localDateTime).toBe('2027-01-01T00:00');
    expect(before.instant).toBe(utc('2026-12-31T10:00:00Z'));
    const after = occurrence(far, utc('2026-12-31T10:30:00Z'));
    expect(after.localDateTime).toBe('2027-01-01T00:00');
    expect(after.until).toBe(utc('2027-01-01T10:00:00Z'));
  });
});

describe('occurrence years', () => {
  it('counts nothing before the start year', () => {
    const early = {
      localDateTime: '2020-06-14T00:00',
      timeZone: CPH,
      repeat: { every: 'year' as const, startYear: 2030 },
    };
    expect(occurrence(early, utc('2026-12-05T12:00:00Z')).years).toBeNull();
  });
});

describe('startYearProblem (M46)', () => {
  it('refuses a start year after the moment’s own year, and nothing else', () => {
    const at = (startYear?: number) => ({
      localDateTime: '2000-06-14T00:00',
      repeat: { every: 'year' as const, ...(startYear ? { startYear } : {}) },
    });
    expect(startYearProblem(at(2001))).toMatch(/no later than/);
    expect(startYearProblem(at(2000))).toBeNull();
    expect(startYearProblem(at(1990))).toBeNull();
    expect(startYearProblem(at())).toBeNull();
    expect(startYearProblem({ localDateTime: '2000-06-14T00:00' })).toBeNull();
  });
});

describe('fillYears', () => {
  it('fills the token with the count, and leaves text without a count alone', () => {
    expect(fillYears('Ana turns {years}', 31)).toBe('Ana turns 31');
    expect(fillYears('{years} years, {years} summers', 10)).toBe('10 years, 10 summers');
    expect(fillYears('Ana turns {years}', null)).toBe('Ana turns {years}');
    expect(fillYears('Ana turns {years}', -2)).toBe('Ana turns {years}');
  });
});

describe('RepeatSchema', () => {
  it('takes yearly and monthly rules, and a start year only with yearly', () => {
    expect(RepeatSchema.safeParse({ every: 'year' }).success).toBe(true);
    expect(RepeatSchema.safeParse({ every: 'year', startYear: 1996 }).success).toBe(true);
    expect(RepeatSchema.safeParse({ every: 'month' }).success).toBe(true);
    expect(RepeatSchema.safeParse({ every: 'month', startYear: 1996 }).success).toBe(false);
    expect(RepeatSchema.safeParse({ every: 'week' }).success).toBe(false);
    expect(RepeatSchema.safeParse({ every: 'year', startYear: 19.5 }).success).toBe(false);
  });
});
