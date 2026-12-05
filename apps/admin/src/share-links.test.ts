import type { Deck, DeckEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { qrFileName, shareCardUrl, shareUrl, shareableMoments } from './share-links';

const event = (id: string, headline: string, visible = true) =>
  ({ id, headline, visible }) as DeckEvent;
const deck = {
  id: 'd1',
  slug: 'winter',
  name: 'Winter',
  events: [event('e1', 'Fado night in Alfama!'), event('e2', 'Hidden', false)],
} as Deck;
const origin = 'https://daymark.example';

describe('share links', () => {
  it('links the deck or one moment, alone or in its deck', () => {
    expect(shareUrl(origin, deck)).toBe('https://daymark.example/d/winter');
    expect(shareUrl(origin, { ...deck, slug: null })).toBe('https://daymark.example/d/d1');
    expect(shareUrl(origin, deck, { moment: 'e1', alone: false })).toBe(
      'https://daymark.example/d/winter/e1',
    );
    expect(shareUrl(origin, deck, { moment: 'e1', alone: true })).toBe(
      'https://daymark.example/d/winter/e1?alone',
    );
  });

  it('points at the card a link shows', () => {
    expect(shareCardUrl(origin, deck)).toBe('https://daymark.example/d/winter/card.jpg');
    expect(shareCardUrl(origin, deck, { moment: 'e1', alone: true })).toBe(
      'https://daymark.example/d/winter/e1/card.jpg',
    );
  });

  it('offers only moments visitors can open, and names QR files after them', () => {
    expect(shareableMoments(deck).map((e) => e.id)).toEqual(['e1']);
    expect(qrFileName(deck, { moment: null, alone: false })).toBe('winter');
    expect(qrFileName(deck, { moment: 'e1', alone: false })).toBe('winter-fado-night-in-alfama');
  });
});
