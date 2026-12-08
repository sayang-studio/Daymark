// Tests for the first-deck guide and the deck it makes.
import { DEFAULT_SETTINGS, DeckCreateSchema, type LibraryImage } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import {
  firstDeck,
  ideaWords,
  newDeck,
  picturesFor,
  stillToCome,
  usableLibrary,
} from './first-deck';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const library: LibraryImage[] = [
  {
    id: 'a',
    key: 'library/a',
    collectionId: 'c-x',
    collection: 'X',
    alt: 'Fireworks over a harbour',
    width: 1,
    height: 1,
  },
  {
    id: 'b',
    key: 'library/b',
    collectionId: 'c-x',
    collection: 'X',
    alt: 'A plane window',
    width: 1,
    height: 1,
  },
];

describe('the first-deck guide', () => {
  it('makes one moment named after the headline, in the idea’s theme', () => {
    const deck = firstDeck({
      headline: '  A week of sun in Lisbon ',
      date: '2027-04-14',
      time: '09:40',
      timeZone: 'Europe/Lisbon',
      idea: 'trip',
      image: { source: { kind: 'library', key: 'library/b' } },
    });
    expect(deck).toEqual({
      name: 'A week of sun in Lisbon',
      theme: { preset: 'summer' },
      events: [
        {
          localDateTime: '2027-04-14T09:40',
          timeZone: 'Europe/Lisbon',
          headline: 'A week of sun in Lisbon',
          images: [{ source: { kind: 'library', key: 'library/b' } }],
        },
      ],
    });
    expect(DeckCreateSchema.safeParse(deck).success).toBe(true);
  });

  it('keeps the instance’s look without an idea, and the big day’s countdown in days', () => {
    const base = { headline: 'x', date: '2027-01-01', time: '', timeZone: 'UTC', image: null };
    expect(firstDeck({ ...base, idea: null })?.theme).toBeUndefined();
    expect(firstDeck({ ...base, idea: null })?.events?.[0]?.localDateTime).toBe('2027-01-01T00:00');
    expect(firstDeck({ ...base, idea: 'day' })?.theme).toEqual({
      preset: 'classic',
      countdown: 'days',
    });
  });

  it('makes nothing without a headline or a real date', () => {
    const base = { date: '2027-01-01', time: '10:00', timeZone: 'UTC', idea: null, image: null };
    expect(firstDeck({ ...base, headline: '  ' })).toBeNull();
    expect(firstDeck({ ...base, headline: 'x', date: '2027-02-30' })).toBeNull();
    expect(firstDeck({ ...base, headline: 'x', date: '' })).toBeNull();
  });

  it('goes on only with a moment still to come, in its own time zone', () => {
    // NOW is 12:00 UTC: 14:00 in Athens, 04:00 in Los Angeles.
    expect(stillToCome('2026-12-05', '13:30', 'Europe/Athens', NOW)).toBe(false);
    expect(stillToCome('2026-12-05', '13:30', 'America/Los_Angeles', NOW)).toBe(true);
    expect(stillToCome('2026-12-04', '', 'UTC', NOW)).toBe(false);
    expect(stillToCome('2026-02-30', '10:00', 'UTC', NOW)).toBe(false);
  });

  it('offers the pictures that suit the idea first', () => {
    expect(ideaWords('trip')[0]).toBe('plane window');
    expect(picturesFor(library, 'trip').map((i) => i.id)).toEqual(['b', 'a']);
    expect(picturesFor(library, 'holidays').map((i) => i.id)).toEqual(['a', 'b']);
    expect(picturesFor(library, null).map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('a new deck', () => {
  const options = { now: NOW, timeZone: 'Europe/Copenhagen', library };

  it('is empty when blank and filled from a template otherwise', () => {
    expect(newDeck('blank', ' Winter ', options)).toEqual({ name: 'Winter' });
    const holidays = newDeck('holidays', '', options);
    expect(holidays.name).toBe('The holidays');
    expect(holidays.theme).toEqual({ preset: 'winter' });
    expect(holidays.events?.[2]?.images?.[0]?.source).toEqual({
      kind: 'library',
      key: 'library/a',
    });
  });

  it('uses no library pictures while the library is off', () => {
    const off = {
      ...DEFAULT_SETTINGS,
      imageSources: { uploads: true, library: false, urls: true },
    };
    expect(usableLibrary(off, library)).toEqual([]);
    expect(usableLibrary(DEFAULT_SETTINGS, library)).toHaveLength(2);
  });
});
