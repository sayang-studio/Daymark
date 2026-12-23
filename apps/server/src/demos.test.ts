// Tests for the demo decks.
import { eventInstant, presentDeck, type LibraryImage, type InstanceSettings } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { USE_CASES } from './content';
import { demoDeck } from './demos';

const NOW = Date.UTC(2026, 11, 5, 12); // 5 December 2026, noon UTC
const DAY = 24 * 60 * 60 * 1000;

const library: LibraryImage[] = [
  {
    id: 'a',
    key: 'library/a',
    collectionId: 'c-milestones',
    collection: 'Milestones',
    alt: 'A pink birthday cake with five lit candles',
    width: 2048,
    height: 1365,
  },
  {
    id: 'b',
    key: 'library/b',
    collectionId: 'c-milestones',
    collection: 'Milestones',
    alt: 'Two gold wedding rings',
    width: 2048,
    height: 1365,
  },
  {
    id: 'c',
    key: 'library/c',
    collectionId: 'c-holidays',
    collection: 'Holidays',
    alt: 'A snowy cabin with lit windows',
    width: 2048,
    height: 1365,
    focus: { x: 0.3, y: 0.6 },
  },
];

const settings: InstanceSettings = {
  registration: 'closed',
  signUpDomains: [],
  imageSources: { uploads: true, library: true, urls: true },
  defaultTheme: {},
  landingPage: true,
  searchIndexing: false,
  updateCheck: false,
  embedCredit: true,
  discoverableDecks: false,
  secondStep: 'off',
  quotas: { storageMb: null, decks: null, photos: null, videos: null },
  mcp: false,
  guestBooks: false,
  guestPhotos: false,
  unlock: { on: false, storageMb: 1024, decks: 100 },
};

describe('demo decks', () => {
  it('puts every moment of every use case in the future', () => {
    for (const useCase of Object.values(USE_CASES)) {
      const deck = demoDeck(useCase, [], NOW);
      expect(deck.events).toHaveLength(useCase.moments.length);
      for (const event of deck.events) expect(eventInstant(event, NOW)).toBeGreaterThan(NOW);
    }
  });

  it('counts birthdays to the age in their headline', () => {
    const deck = presentDeck(demoDeck(USE_CASES.birthday, library, NOW), settings, NOW);
    const ida = deck.events.find((e) => e.headline.startsWith('Ida'));
    expect(ida?.headline).toBe('Ida turns 30');
    expect(Math.round(((ida?.instant ?? 0) - NOW) / DAY)).toBe(18);
    expect(deck.events.map((e) => e.headline)).toContain('Grandpa Aksel turns 80');
  });

  it('takes pictures from the library by description, each once', () => {
    const deck = demoDeck(USE_CASES.birthday, library, NOW);
    expect(deck.events[0]?.images).toEqual([
      {
        id: 'demo-birthday-1-image',
        source: { kind: 'library', key: 'library/a' },
        alt: 'A pink birthday cake with five lit candles',
      },
    ]);
    const christmas = demoDeck(USE_CASES.christmas, library, NOW);
    const eve = christmas.events.find((e) => e.headline === 'Home for the holidays');
    expect(eve?.images[0]?.focus).toEqual({ x: 0.3, y: 0.6 });
    const keys = demoDeck(USE_CASES.wedding, library, NOW).events.flatMap((e) =>
      e.images.map((i) => i.source),
    );
    expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(keys.length);
  });

  it('shows the gradient when the library is empty or switched off', () => {
    expect(demoDeck(USE_CASES.trip, [], NOW).events.every((e) => e.images.length === 0)).toBe(true);
    const off = { ...settings, imageSources: { uploads: true, library: false, urls: true } };
    const deck = presentDeck(demoDeck(USE_CASES.birthday, library, NOW), off, NOW);
    expect(deck.events.every((e) => e.images.length === 0)).toBe(true);
  });

  it('keeps Christmas Eve on the 24th at six in the evening, every year', () => {
    const deck = presentDeck(demoDeck(USE_CASES.christmas, library, NOW), settings, NOW);
    const eve = deck.events.find((e) => e.headline === 'Home for the holidays');
    expect(eve?.localDateTime).toBe('2026-12-24T18:00');
    expect(eve?.repeat?.every).toBe('year');
  });

  it('keeps a birthday on 29 February valid in its year of birth', () => {
    // 18 days after 11 February 2028 is 29 February 2028.
    const leap = Date.UTC(2028, 1, 11, 12);
    const deck = demoDeck(USE_CASES.birthday, [], leap);
    const [ida] = deck.events;
    expect(ida?.localDateTime).toBe('1998-02-28T15:00');
    expect(ida && eventInstant(ida, leap)).toBeGreaterThan(leap);
  });

  it('gives each use case a theme that suits it', () => {
    const themes = Object.values(USE_CASES).map((u) => [
      u.slug,
      presentDeck(demoDeck(u, library, NOW), settings, NOW).events[0]?.theme.preset,
    ]);
    expect(Object.fromEntries(themes)).toEqual({
      birthday: 'party',
      wedding: 'quiet',
      trip: 'summer',
      christmas: 'winter',
      reunion: 'coast',
    });
  });
});
