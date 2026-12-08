// Tests for the print options and printed dates.
import { describe, expect, it } from 'vitest';

import { doorDay, printDate, printDaysLeft, printOptions, printPath } from './print';
import { zonedToInstant } from './time';

const at = (local: string, zone: string) => zonedToInstant(local, zone);

describe('printOptions', () => {
  it('reads a query and falls back for anything unknown', () => {
    expect(printOptions({ kind: 'cards', size: 'a3', moment: 'm1', days: '1' })).toEqual({
      kind: 'cards',
      size: 'a3',
      moment: 'm1',
      days: true,
    });
    expect(printOptions({ kind: 'mug', size: 'letter' })).toEqual({
      kind: 'poster',
      size: 'a4',
      moment: null,
      days: false,
    });
  });

  it('builds the address, with a moment and the days only for a poster', () => {
    expect(printPath('d 1', { kind: 'poster', size: 'a3', moment: 'm1', days: true }, 'pdf')).toBe(
      '/api/decks/d%201/print.pdf?kind=poster&size=a3&moment=m1&days=1',
    );
    expect(printPath('d1', { kind: 'cards', size: 'a4', moment: 'm1', days: true }, 'svg')).toBe(
      '/api/decks/d1/print.svg?kind=cards&size=a4',
    );
  });
});

describe('printDate', () => {
  it('says the weekday, the date and the time in the moment’s zone', () => {
    expect(printDate(at('2027-02-12T14:05', 'Europe/Oslo'), 'Europe/Oslo')).toBe(
      'Friday 12 February 2027 · 14:05',
    );
  });

  it('leaves out a midnight time', () => {
    expect(printDate(at('2027-03-14T00:00', 'America/New_York'), 'America/New_York')).toBe(
      'Sunday 14 March 2027',
    );
  });
});

describe('printDaysLeft', () => {
  const zone = 'Europe/Lisbon';
  const now = at('2026-12-06T09:00', zone);
  it('counts calendar days and says when they were counted', () => {
    expect(printDaysLeft(at('2027-02-12T14:05', zone), zone, now)).toBe(
      '68 days to go, as of 6 December 2026',
    );
    expect(printDaysLeft(at('2026-12-07T01:00', zone), zone, now)).toBe(
      'Tomorrow, as of 6 December 2026',
    );
    expect(printDaysLeft(at('2026-12-06T23:00', zone), zone, now)).toBe(
      'Today, as of 6 December 2026',
    );
  });

  it('counts across a daylight saving change by the calendar', () => {
    const before = at('2027-03-27T12:00', zone);
    expect(printDaysLeft(at('2027-03-29T00:30', zone), zone, before)).toMatch(/^2 days to go/);
  });

  it('has nothing to say once the day has passed', () => {
    expect(printDaysLeft(at('2026-12-01T10:00', zone), zone, now)).toBeNull();
  });
});

describe('doorDay', () => {
  it('is the day of the month in the reveal’s zone', () => {
    expect(doorDay(at('2026-12-24T07:00', 'Pacific/Auckland'), 'Pacific/Auckland')).toBe('24');
  });
});
