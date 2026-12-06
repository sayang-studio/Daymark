// The guest book's frame on a deck page (M32): a button and an empty sheet the browser fills from
// JSON, so the page itself never carries a greeting. What the sheet does is in e2e/guestbook.spec.ts.
import { DEFAULT_THEME, REACTIONS, type PresentedDeck, type PresentedEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { renderDeck } from './render';

const event = (id: string, headline: string): PresentedEvent => ({
  id,
  instant: Date.parse('2027-01-22T20:00:00Z'),
  localDateTime: '2027-01-22T21:00',
  timeZone: 'Europe/Oslo',
  until: null,
  repeat: null,
  years: null,
  template: null,
  eyebrow: '',
  headline,
  arrivalText: '',
  route: null,
  images: [],
  theme: DEFAULT_THEME,
  memory: null,
  past: false,
  covered: false,
  revealedAt: null,
  programme: null,
});

const deck: PresentedDeck = {
  name: 'Northern lights',
  description: '',
  backdrop: null,
  opening: 0,
  events: [event('a', 'Chasing the aurora'), event('b', 'Dogs & <sleds>')],
};
const options = { now: Date.parse('2026-12-05T12:00:00Z'), imageUrl: () => null };
const guestBook = { source: '/d/aurora/guestbook.json', action: '/api/guestbook/aurora' };

describe('the guest book on a deck page', () => {
  it('draws a button and an empty sheet that knows each moment', () => {
    const html = renderDeck(deck, { ...options, guestBook });
    expect(html).toContain('data-guestbook aria-haspopup="dialog" aria-label="Guest book"');
    expect(html).toContain('data-source="/d/aurora/guestbook.json"');
    expect(html).toContain('data-action="/api/guestbook/aurora"');
    expect(html).toContain('<li data-gb-for="1" data-id="b">Dogs &amp; &lt;sleds&gt;</li>');
    for (const r of REACTIONS) expect(html).toContain(`data-reaction="${r}"`);
    expect(html).toContain('maxlength="280"');
  });

  it('is left out without the option, and in a kiosk', () => {
    expect(renderDeck(deck, options)).not.toContain('data-guestbook');
    const kiosk = { seconds: 30, version: 'v', poll: '/d/aurora/kiosk.json' };
    expect(renderDeck(deck, { ...options, guestBook, kiosk })).not.toContain('data-guestbook');
  });
});

describe('“Add photos” on a deck page (M33)', () => {
  const guestPhotos = { base: '/app/guest-photos/aurora/', ids: ['', 'b'] };

  it('links to the upload page of the moment in view, hidden where a moment takes none', () => {
    const first = renderDeck(deck, { ...options, guestPhotos });
    expect(first).toContain(
      'data-guest-photos data-base="/app/guest-photos/aurora/" data-ids=" b"',
    );
    expect(first).toContain('href="/app/guest-photos/aurora/" aria-label="Add photos" hidden>');
    const second = renderDeck({ ...deck, opening: 1 }, { ...options, guestPhotos });
    expect(second).toContain('href="/app/guest-photos/aurora/b" aria-label="Add photos">');
  });

  it('is left out without the option, and in a kiosk', () => {
    expect(renderDeck(deck, options)).not.toContain('data-guest-photos');
    const kiosk = { seconds: 30, version: 'v', poll: '/d/aurora/kiosk.json' };
    expect(renderDeck(deck, { ...options, guestPhotos, kiosk })).not.toContain('data-guest-photos');
  });
});
