// TV and kiosk mode (M36): the deck drawn for a screen on the wall, and the rules its script
// follows. What the script does in a browser is in e2e/kiosk.spec.ts.
import { DEFAULT_THEME, type PresentedDeck, type PresentedEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { DRIFT_PX, driftOffset, pollVerdict } from './kiosk';
import { renderDeck } from './render';
import { DECK_CSS } from './styles';

const NOW = Date.parse('2026-12-05T12:00:00Z');

const event = (id: string, headline: string, iso: string): PresentedEvent => ({
  id,
  instant: Date.parse(iso),
  localDateTime: iso.slice(0, 16),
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
  events: [
    event('a', 'Chasing the aurora', '2027-01-22T20:00:00Z'),
    event('b', 'Dog sledding', '2027-02-10T07:00:00Z'),
  ],
};

const options = { now: NOW, imageUrl: () => null };
const kiosk = { seconds: 30, version: 'abc123', poll: '/d/aurora/kiosk.json' };

describe('a deck drawn for a kiosk', () => {
  it('has the moments and nothing to press', () => {
    const html = renderDeck(deck, {
      ...options,
      kiosk,
      calendar: { links: () => ({ ics: '', google: '', outlook: '' }), feed: null },
    });
    expect(html).toContain('class="dm-deck dm-kiosk"');
    expect(html).toContain('data-kiosk="30"');
    expect(html).toContain('data-kiosk-version="abc123"');
    expect(html).toContain('data-kiosk-poll="/d/aurora/kiosk.json"');
    expect(html).toContain('Chasing the aurora');
    expect(html).toContain('data-kiosk-status role="status" hidden');
    for (const control of ['data-all', 'dm-dots', 'dm-arrows', 'dm-made', 'data-cal', '<dialog']) {
      expect(html, control).not.toContain(control);
    }
  });

  it('is the ordinary deck without the option', () => {
    const html = renderDeck(deck, options);
    expect(html).not.toContain('dm-kiosk');
    expect(html).not.toContain('data-kiosk');
    expect(html).toContain('dm-dots');
  });

  it('carries the kiosk on an empty deck too, so it still reloads into its moments', () => {
    const html = renderDeck({ ...deck, events: [] }, { ...options, kiosk });
    expect(html).toContain('data-kiosk="30"');
    expect(html).toContain('Nothing to count down to yet.');
  });

  it('escapes what it carries', () => {
    const html = renderDeck(deck, { ...options, kiosk: { ...kiosk, poll: '/d/"x"/kiosk.json' } });
    expect(html).toContain('data-kiosk-poll="/d/&quot;x&quot;/kiosk.json"');
  });

  it('stops the drift under reduced motion, and keeps the words inside the safe area', () => {
    const reduced = DECK_CSS.slice(DECK_CSS.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.dm-kiosk .dm-top, .dm-kiosk .dm-content { transition: none; }');
    expect(DECK_CSS).toContain('.dm-kiosk .dm-top { padding: 5cqh 5cqw 0; }');
    expect(DECK_CSS).toContain('.dm-kiosk { cursor: none; }');
  });
});

describe('the drift', () => {
  it('stays within a few pixels and keeps moving', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 2000; n++) {
      const { x, y } = driftOffset(n);
      expect(Math.abs(x)).toBeLessThanOrEqual(DRIFT_PX);
      expect(Math.abs(y)).toBeLessThanOrEqual(DRIFT_PX);
      seen.add(`${String(x)},${String(y)}`);
    }
    // Many places, so no one pixel holds the same light for long.
    expect(seen.size).toBeGreaterThan(100);
    expect(driftOffset(1)).not.toEqual(driftOffset(2));
  });
});

describe('what a kiosk does with the server’s answer', () => {
  it('reloads when the deck changed', () => {
    expect(pollVerdict('a1', { status: 200, version: 'a1' })).toBe('keep');
    expect(pollVerdict('a1', { status: 200, version: 'b2' })).toBe('reload');
  });

  it('reloads when the deck closed to it, to show the gate or the missing page', () => {
    expect(pollVerdict('a1', { status: 404 })).toBe('reload');
    expect(pollVerdict('a1', { status: 401 })).toBe('reload');
  });

  it('keeps counting through a server error or an odd answer', () => {
    expect(pollVerdict('a1', { status: 500 })).toBe('keep');
    expect(pollVerdict('a1', { status: 503 })).toBe('keep');
    expect(pollVerdict('a1', { status: 200, version: 42 })).toBe('keep');
    expect(pollVerdict('a1', { status: 200 })).toBe('keep');
  });
});
