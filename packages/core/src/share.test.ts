// Tests for shared addresses and the days-left words.
import { describe, expect, it } from 'vitest';

import {
  cardPath,
  daysUntil,
  deckPath,
  embedOptions,
  embedPath,
  momentPath,
  momentTitle,
  nextDayStart,
  whenWords,
} from './share';
import { zonedToInstant } from './time';

const at = (local: string, zone: string) => zonedToInstant(local, zone);

describe('shared addresses', () => {
  it('names a deck, a moment, alone or not, and their cards', () => {
    expect(deckPath('winter')).toBe('/d/winter');
    expect(momentPath('winter', 'abc')).toBe('/d/winter/abc');
    expect(momentPath('winter', 'abc', true)).toBe('/d/winter/abc?alone');
    expect(cardPath('winter')).toBe('/d/winter/card.jpg');
    expect(cardPath('winter', 'abc')).toBe('/d/winter/abc/card.jpg');
    expect(deckPath('a b/c')).toBe('/d/a%20b%2Fc');
  });

  it('names a moment’s embed, with its size and style', () => {
    expect(embedPath('winter', 'abc')).toBe('/e/winter/abc?size=card&style=dark');
    expect(embedPath('a b', 'c/d', { size: 'banner', style: 'light' })).toBe(
      '/e/a%20b/c%2Fd?size=banner&style=light',
    );
  });

  it('reads an embed’s size and style, falling back to a dark card', () => {
    expect(embedOptions('square', 'light')).toEqual({ size: 'square', style: 'light' });
    expect(embedOptions(undefined, undefined)).toEqual({ size: 'card', style: 'dark' });
    expect(embedOptions('toString', 'neon')).toEqual({ size: 'card', style: 'dark' });
  });
});

describe('days left', () => {
  const zone = 'Europe/Copenhagen';
  const fado = at('2027-03-14T19:00', zone);

  it('counts calendar days in the moment’s zone', () => {
    expect(daysUntil(fado, zone, at('2027-03-14T00:01', zone))).toBe(0);
    expect(daysUntil(fado, zone, at('2027-03-13T23:59', zone))).toBe(1);
    expect(daysUntil(fado, zone, at('2027-01-31T08:00', zone))).toBe(42);
    expect(daysUntil(fado, zone, at('2027-03-15T00:00', zone))).toBe(-1);
  });

  it('isn’t moved by a daylight saving change, or by the server’s own zone', () => {
    // Copenhagen moves its clocks on 28 March 2027.
    const easter = at('2027-03-29T00:30', zone);
    expect(daysUntil(easter, zone, at('2027-03-27T23:30', zone))).toBe(2);
    // Counted in Auckland's own date, wherever the server runs.
    const auckland = 'Pacific/Auckland';
    const kiwi = at('2027-01-01T00:00', auckland);
    expect(daysUntil(kiwi, auckland, at('2026-12-31T23:30', auckland))).toBe(1);
  });

  it('says it the way a link preview does', () => {
    expect(whenWords(fado, zone, at('2027-01-31T08:00', zone))).toBe('In 42 days');
    expect(whenWords(fado, zone, at('2027-03-13T09:00', zone))).toBe('Tomorrow');
    expect(whenWords(fado, zone, at('2027-03-14T21:00', zone))).toBe('Today');
    expect(whenWords(fado, zone, at('2027-04-01T09:00', zone))).toBe('14 March 2027');
    const event = { headline: 'Fado night', instant: fado, timeZone: zone };
    expect(momentTitle(event, at('2027-01-31T08:00', zone))).toBe('Fado night, in 42 days');
    expect(momentTitle(event, at('2027-03-13T08:00', zone))).toBe('Fado night, tomorrow');
    expect(momentTitle(event, at('2027-04-01T08:00', zone))).toBe('Fado night, on 14 March 2027');
  });

  it('knows when those words next change: the zone’s next midnight', () => {
    expect(nextDayStart(zone, at('2027-01-31T08:00', zone))).toBe(at('2027-02-01T00:00', zone));
    // The night the clocks go forward is an hour shorter.
    expect(nextDayStart(zone, at('2027-03-28T01:00', zone))).toBe(at('2027-03-29T00:00', zone));
    expect(nextDayStart('Asia/Kolkata', at('2027-01-31T23:59', 'Asia/Kolkata'))).toBe(
      at('2027-02-01T00:00', 'Asia/Kolkata'),
    );
  });
});
