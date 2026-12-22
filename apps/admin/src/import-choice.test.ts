// Tests for the import dialog's choices: the file's kind, the date order and the deck's name.
import type { ImportCandidate } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import {
  dayFirst,
  deckNameFor,
  fileKind,
  shownHeadline,
  shownTime,
  startTicked,
} from './import-choice';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const base: ImportCandidate = {
  key: 'a',
  headline: 'Ana turns {years}',
  eyebrow: 'Birthday',
  localDateTime: '1990-03-14T00:00',
  timeZone: 'Europe/Copenhagen',
  repeat: { every: 'year', startYear: 1990 },
  past: false,
  duplicate: false,
  note: null,
};

describe('import choices', () => {
  it('tells files apart by their name', () => {
    expect(['a.ics', 'b.CSV', 'c.vcf', 'd.zip', 'e.pdf'].map(fileKind)).toEqual([
      'ics',
      'csv',
      'vcf',
      'deck',
      null,
    ]);
  });

  it('reads the date order from the locale', () => {
    expect(dayFirst('da-DK')).toBe(true);
    expect(dayFirst('en-US')).toBe(false);
  });

  it('names a new deck after the file, or Birthdays', () => {
    expect(deckNameFor('ics', 'family_trips.ics')).toBe('family trips');
    expect(deckNameFor('ics', null)).toBe('From my calendar');
    expect(deckNameFor('csv', 'contacts.csv')).toBe('Birthdays');
  });

  it('starts with the coming moments ticked, not past ones or duplicates', () => {
    const ticked = startTicked([
      base,
      { ...base, key: 'b', past: true },
      { ...base, key: 'c', duplicate: true },
    ]);
    expect([...ticked]).toEqual(['a']);
  });

  it('shows a birthday by its next day and age, and a timed moment with its time', () => {
    expect(shownHeadline(base, NOW)).toBe('Ana turns 37');
    // ICU versions differ on commas, so only the parts are checked.
    expect(shownTime(base, NOW, 'en-GB')).toMatch(/^Sun,? 14 Mar 2027$/);
    const trip = {
      ...base,
      repeat: null,
      localDateTime: '2027-05-14T09:15',
      timeZone: 'Europe/Lisbon',
    };
    expect(shownTime(trip, NOW, 'en-GB')).toMatch(/^Fri,? 14 May 2027,? (at )?09:15$/);
    const midnight = { ...trip, localDateTime: '2027-05-14T00:00' };
    expect(shownTime(midnight, NOW, 'en-GB')).toMatch(/^Fri,? 14 May 2027$/);
    expect(shownTime({ ...midnight, timed: true }, NOW, 'en-GB')).toMatch(
      /^Fri,? 14 May 2027,? (at )?00:00$/,
    );
  });
});
