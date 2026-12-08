// Tests for the share dialog's links and embed code.
import type { Deck, DeckEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import {
  embedSnippet,
  embedUrl,
  qrFileName,
  shareCardUrl,
  shareUrl,
  shareableMoments,
} from './share-links';

const NOW = Date.parse('2026-12-06T12:00:00Z');

const event = (id: string, headline: string, visible = true) =>
  ({ id, headline, visible, localDateTime: '2027-01-01T12:00', timeZone: 'UTC' }) as DeckEvent;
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

  it('leaves out a past moment a deck hides after its day, whose link answers 404 (M26)', () => {
    const past = {
      ...event('p', 'Last summer'),
      localDateTime: '2026-06-01T12:00',
      timeZone: 'Europe/Copenhagen',
    } as DeckEvent;
    const soon = {
      ...event('s', 'Next summer'),
      localDateTime: '2027-06-01T12:00',
      timeZone: 'Europe/Copenhagen',
    } as DeckEvent;
    const both = { ...deck, events: [past, soon] };
    expect(shareableMoments({ ...both, afterDay: 'hide' }, NOW).map((e) => e.id)).toEqual(['s']);
    expect(shareableMoments({ ...both, afterDay: 'keep' }, NOW).map((e) => e.id)).toEqual([
      'p',
      's',
    ]);
  });

  it('offers only moments visitors can open, and names QR files after them', () => {
    expect(shareableMoments(deck, NOW).map((e) => e.id)).toEqual(['e1']);
    expect(qrFileName(deck, { moment: null, alone: false })).toBe('winter');
    expect(qrFileName(deck, { moment: 'e1', alone: false })).toBe('winter-fado-night-in-alfama');
  });
});

describe('embeds', () => {
  const fado = { id: 'e1', headline: 'Fado "night" <in> Alfama & more' };

  it('addresses a moment’s embed with its size and style', () => {
    expect(embedUrl(origin, deck, 'e1', { size: 'square', style: 'light' })).toBe(
      'https://daymark.example/e/winter/e1?size=square&style=light',
    );
  });

  it('writes an iframe sized for the choice, its title escaped', () => {
    expect(embedSnippet(origin, deck, fado, { size: 'banner', style: 'dark' }, 'iframe')).toBe(
      '<iframe src="https://daymark.example/e/winter/e1?size=banner&amp;style=dark" title="Countdown to Fado &quot;night&quot; &lt;in&gt; Alfama &amp; more" width="728" height="120" style="border:0;border-radius:16px;max-width:100%" loading="lazy"></iframe>',
    );
  });

  it('writes a placeholder and the instance’s script', () => {
    expect(
      embedSnippet(
        origin,
        { ...deck, slug: null },
        fado,
        { size: 'card', style: 'light' },
        'script',
      ),
    ).toBe(
      '<div data-daymark="d1/e1" data-size="card" data-style="light" data-title="Countdown to Fado &quot;night&quot; &lt;in&gt; Alfama &amp; more"></div>\n<script src="https://daymark.example/embed.js" async></script>',
    );
  });
});
