// Tests for what goes on a preview card.
import { DEFAULT_SETTINGS, presentDeck, type Deck } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { cardInput } from './cards';

const DAY = 86_400_000;
const instant = Date.parse('2026-06-01T18:00:00+02:00');
const deck: Deck = {
  id: 'd1',
  name: 'Lisbon',
  slug: null,
  enabled: true,
  showOnDashboard: true,
  access: 'link',
  order: 'chronological',
  theme: {},
  events: [
    {
      id: 'm1',
      headline: 'Fado night',
      localDateTime: '2026-06-01T18:00',
      timeZone: 'Europe/Copenhagen',
      visible: true,
      images: [],
    },
  ],
};
const words = (afterDay: 'keep' | 'memories', now: number) => {
  const presented = presentDeck({ ...deck, afterDay }, DEFAULT_SETTINGS, now);
  const { spec } = cardInput(deck, presented, presented.events[0] ?? null, now);
  return spec.kind === 'moment' ? [spec.when, spec.date] : null;
};

describe('the words on a preview card', () => {
  it('count down with the date beside', () => {
    expect(words('keep', instant - 42 * DAY)).toEqual(['In 42 days', '1 June 2026']);
  });
  it('give the date once when the moment has been', () => {
    expect(words('keep', instant + 40 * DAY)).toEqual(['1 June 2026', null]);
  });
  it('say how long ago a memory was, as the deck does (M26)', () => {
    expect(words('memories', instant + 40 * DAY)).toEqual(['40 days ago', '1 June 2026']);
  });
});
