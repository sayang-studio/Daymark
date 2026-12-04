import type { Deck, DeckEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import {
  deckChips,
  deckMeta,
  deckPath,
  joinLocal,
  momentStatus,
  nextMoment,
  placeOf,
  splitLocal,
} from './deck-info';

const NOW = Date.parse('2026-12-04T12:00:00Z');

const ev = (id: string, local: string, over: Partial<DeckEvent> = {}): DeckEvent => ({
  id,
  localDateTime: local,
  timeZone: 'Europe/Copenhagen',
  headline: `Moment ${id}`,
  visible: true,
  images: [],
  ...over,
});

const deck = (events: DeckEvent[], over: Partial<Deck> = {}): Deck => ({
  id: 'd1',
  name: 'Winter',
  slug: null,
  enabled: true,
  showOnDashboard: true,
  access: 'private',
  order: 'chronological',
  theme: {},
  events,
  ...over,
});

describe('deck summaries', () => {
  const winter = deck([
    ev('a', '2026-11-20T15:00'),
    ev('b', '2027-01-09T19:00'),
    ev('c', '2027-01-01T00:00'),
    ev('d', '2026-12-10T10:00', { visible: false }),
  ]);

  it('finds the next visible moment', () => {
    expect(nextMoment(winter, NOW)?.event.id).toBe('c');
    expect(nextMoment(deck([ev('a', '2026-11-20T15:00')]), NOW)).toBeNull();
  });

  it('counts moments and arrivals', () => {
    expect(deckMeta(winter, NOW)).toBe('3 moments · 1 arrived');
    expect(deckMeta(deck([ev('a', '2026-11-20T15:00')]), NOW)).toBe('1 moment · all arrived');
    expect(deckMeta(deck([ev('b', '2027-01-09T19:00')]), NOW)).toBe('1 moment · next 9 Jan');
    expect(deckMeta(deck([]), NOW)).toBe('No moments yet');
  });

  it('says who can open it', () => {
    expect(deckChips(winter)).toEqual([{ label: 'Private', tone: '' }]);
    expect(
      deckChips(deck([], { access: 'password', enabled: false, showOnDashboard: false })).map(
        (c) => c.label,
      ),
    ).toEqual(['Disabled', 'Public link', 'Password', 'Hidden']);
  });

  it('describes a moment in the list', () => {
    expect(momentStatus(ev('a', '2026-11-20T15:00'), NOW)).toBe('Arrived 13 days ago');
    expect(momentStatus(ev('c', '2027-01-01T00:00'), NOW)).toBe('In 28 days · 1 Jan');
    expect(momentStatus(ev('d', '2027-01-01T00:00', { visible: false }), NOW)).toBe(
      'Hidden from the deck',
    );
  });

  it('builds addresses and splits local times', () => {
    expect(deckPath({ id: 'd1', slug: null })).toBe('/d/d1');
    expect(deckPath({ id: 'd1', slug: 'winter' })).toBe('/d/winter');
    expect(splitLocal('2027-01-09T19:00')).toEqual({ date: '2027-01-09', time: '19:00' });
    expect(joinLocal('2027-01-09', '')).toBe('2027-01-09T00:00');
    expect(placeOf('Asia/Kuala_Lumpur')).toBe('Kuala Lumpur');
  });
});
