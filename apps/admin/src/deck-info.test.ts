// Tests for the deck summaries shown on dashboard cards.
import type { Deck, DeckEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import {
  daysUntil,
  deckChips,
  deckMeta,
  deckPath,
  joinLocal,
  momentStatus,
  nextMoment,
  placeOf,
  splitLocal,
  tooLargeToImport,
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
    expect(
      momentStatus(
        {
          ...ev('s', '2027-02-14T09:40'),
          reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
        },
        NOW,
      ),
    ).toMatch(/^Covered until 18 Dec · In \d+ days · 14 Feb$/);
    expect(momentStatus(ev('a', '2026-11-20T15:00'), NOW)).toBe('Arrived 14 days ago');
    expect(momentStatus(ev('c', '2027-01-01T00:00'), NOW)).toBe('In 28 days · 1 Jan');
    expect(momentStatus(ev('d', '2027-01-01T00:00', { visible: false }), NOW)).toBe(
      'Hidden from the deck',
    );
  });

  it('counts a yearly birthday in the past to its next time, with its years', () => {
    const birthday = ev('r', '2020-11-20T00:00', {
      repeat: { every: 'year', startYear: 1996 },
      headline: 'Ana turns {years}',
    });
    const birthdays = deck([birthday, ev('c', '2027-01-01T00:00')]);
    expect(nextMoment(birthdays, NOW)?.event.id).toBe('c');
    const alone = nextMoment(deck([birthday]), NOW);
    expect(alone?.at).toBe(Date.parse('2027-11-19T23:00:00Z'));
    expect(alone?.headline).toBe('Ana turns 31');
    expect(deckMeta(deck([birthday]), NOW)).toBe('1 moment · next 20 Nov');
    expect(momentStatus(birthday, NOW)).toBe('In 351 days · 20 Nov · every year');
  });

  it('shows a repeating moment as arrived on its day only', () => {
    const today = ev('t', '2025-12-04T08:00', { repeat: { every: 'month' } });
    expect(momentStatus(today, NOW)).toBe('Arrived today · every month');
    expect(deckMeta(deck([today]), NOW)).toBe('1 moment · all arrived');
    expect(nextMoment(deck([today]), NOW)).toBeNull();
    const tomorrow = NOW + 86_400_000;
    expect(momentStatus(today, tomorrow)).toBe('In 30 days · 4 Jan · every month');
  });

  it("counts calendar days in the moment's zone, like the card and the deck", () => {
    // 42 days and five hours away: the deck says 42, not 43 whole-or-part days.
    const later = ev('l', '2027-01-15T18:00');
    expect(momentStatus(later, NOW)).toBe('In 42 days · 15 Jan');
    expect(daysUntil(Date.parse('2027-01-15T17:00:00Z'), 'Europe/Copenhagen', NOW)).toBe(42);
    expect(momentStatus(ev('e', '2026-12-04T22:00'), NOW)).toBe('Today · 4 Dec');
    expect(momentStatus(ev('y', '2026-12-03T23:30'), NOW)).toBe('Arrived 1 day ago');
  });

  it('builds addresses and splits local times', () => {
    expect(deckPath({ id: 'd1', slug: null })).toBe('/d/d1');
    expect(deckPath({ id: 'd1', slug: 'winter' })).toBe('/d/winter');
    expect(splitLocal('2027-01-09T19:00')).toEqual({ date: '2027-01-09', time: '19:00' });
    expect(joinLocal('2027-01-09', '')).toBe('2027-01-09T00:00');
    expect(placeOf('Asia/Kuala_Lumpur')).toBe('Kuala Lumpur');
  });
});

describe('tooLargeToImport', () => {
  it('says which limit an export passes', () => {
    expect(tooLargeToImport('Winter', 'size')).toMatch(/^Winter is exported.*at most 100 MB/);
    expect(tooLargeToImport('Winter', 'photos')).toMatch(/at most 400 photographs/);
  });
});
