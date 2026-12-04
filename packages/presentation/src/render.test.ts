import { DEFAULT_THEME, type PresentedDeck, type PresentedEvent } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { arrivedAgo, formatDate, formatDay, formatWhen } from './format';
import { countdownDigits, countdownLabel, esc, renderDeck } from './render';

const at = (iso: string) => Date.parse(iso);
const NOW = at('2026-12-04T12:00:00Z');

const event = (over: Partial<PresentedEvent>): PresentedEvent => ({
  id: 'e',
  instant: at('2027-01-01T00:00:00+01:00'),
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  eyebrow: 'Aalborg · New Year’s Eve',
  headline: 'Counting down to midnight, together',
  arrivalText: 'Happy new year',
  route: null,
  images: [],
  theme: DEFAULT_THEME,
  ...over,
});

const deck: PresentedDeck = {
  name: 'Winter, worth waiting for',
  description: '',
  opening: 1,
  events: [
    event({
      id: 'a',
      instant: at('2026-11-20T15:00:00+01:00'),
      timeZone: 'Europe/Copenhagen',
      headline: 'Moving into the flat by the fjord',
      arrivalText: 'We are home',
    }),
    event({
      id: 'b',
      images: [
        {
          source: { kind: 'url', url: 'https://images.example.com/snow.jpg?a=1&b=2' },
          focus: { x: 0.25, y: 0.6 },
          alt: 'Snow on the fjord',
        },
        { source: { kind: 'upload', key: 'u/x.jpg' }, focus: { x: 0.5, y: 0.5 }, alt: '' },
      ],
    }),
    event({
      id: 'c',
      instant: at('2027-02-14T09:40:00+01:00'),
      headline: 'Counting down to <a week> of sun',
      route: { from: 'AAL', via: 'AMS', to: 'LIS' },
      theme: { ...DEFAULT_THEME, kenBurns: false, headline: 'sans', accent: '#112233' },
    }),
  ],
};

const html = renderDeck(deck, {
  now: NOW,
  imageUrl: (s) => (s.kind === 'url' ? s.url : null),
});

describe('formatting', () => {
  it('writes dates in the event’s own zone', () => {
    const instant = at('2027-02-14T09:40:00+01:00');
    expect(formatWhen(instant, 'Europe/Copenhagen')).toBe('Sunday 14 February 2027 · 09:40 CET');
    expect(formatDate(instant, 'Europe/Copenhagen')).toBe('Sun 14 Feb 2027');
    expect(formatDay(instant, 'Europe/Copenhagen')).toBe('14 Feb');
    // The same instant is already the evening in Kuala Lumpur.
    expect(formatWhen(instant, 'Asia/Kuala_Lumpur')).toMatch(/^Sunday 14 February 2027 · 16:40/);
  });

  it('says how long ago a moment arrived', () => {
    const t = at('2026-11-20T15:00:00Z');
    expect(arrivedAgo(t, t + 1000)).toBe('Arrived today');
    expect(arrivedAgo(t, t + 86_400_000)).toBe('Arrived yesterday');
    expect(arrivedAgo(t, t + 13.5 * 86_400_000)).toBe('Arrived 13 days ago');
  });

  it('pads the countdown like the design and reads it out', () => {
    const target = NOW + ((72 * 24 + 10) * 3600 + 47 * 60 + 9) * 1000;
    expect(countdownDigits(target, NOW)).toEqual({ d: '72', h: '10', m: '47', s: '09' });
    expect(countdownLabel(target, NOW, 'Lisbon')).toBe(
      '72 days, 10 hours, 47 minutes until Lisbon',
    );
  });
});

describe('renderDeck', () => {
  it('renders a section per moment and opens on the one the deck chose', () => {
    expect(html.match(/<section class="dm-moment/g)).toHaveLength(3);
    expect(html).toContain('data-opening="1"');
    expect(html).toContain('<span class="dm-pos" data-pos>02 / 03</span>');
    expect(html).toMatch(/id="moment-2"[^>]*data-state="counting"/);
    expect(html).toMatch(/class="dm-moment dm-kb is-active" id="moment-2"/);
  });

  it('shows the arrival for a moment that has passed', () => {
    expect(html).toMatch(/id="moment-1"[^>]*data-state="arrived"/);
    expect(html).toContain('<p class="dm-arrived">We are home</p>');
    expect(html).toContain('Arrived 13 days ago</span> · Fri 20 Nov 2026');
  });

  it('escapes every value', () => {
    expect(html).toContain('Counting down to &lt;a week&gt; of sun');
    expect(html).not.toContain('<a week>');
    expect(html).toContain('src="https://images.example.com/snow.jpg?a=1&amp;b=2"');
    expect(esc(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;');
  });

  it('keeps images in order with their focus, and falls back without any', () => {
    expect(html).toContain('alt="Snow on the fjord" loading="eager"');
    expect(html).toContain('--fx:25%;--fy:60%');
    expect(html).not.toContain('u/x.jpg');
    expect(html.match(/class="dm-fallback"/g)).toHaveLength(2);
  });

  it('draws the route with its stop, and applies the theme', () => {
    expect(html).toContain('aria-label="From AAL via AMS to LIS"');
    expect(html).toContain('<span class="dm-via">AMS</span>');
    expect(html).toMatch(/class="dm-moment" id="moment-3"[^>]*--dm-accent:#112233/);
    expect(html).toContain('dm-headline dm-h-sans');
  });

  it('offers navigation only when there is somewhere to go', () => {
    expect(html).toContain('aria-label="All moments"');
    expect(html.match(/class="dm-dotbtn"/g)).toHaveLength(3);
    const single = renderDeck(
      { ...deck, events: [event({})], opening: 0 },
      { now: NOW, imageUrl: () => null },
    );
    expect(single).not.toContain('dm-dots');
    expect(single).not.toContain('data-go="next"');
  });

  it('has a quiet state for an empty deck', () => {
    const empty = renderDeck(
      { ...deck, events: [], opening: -1 },
      { now: NOW, imageUrl: () => null },
    );
    expect(empty).toContain('Nothing to count down to yet.');
  });
});

describe('image sizes', () => {
  it('offers a srcset when the caller has one', () => {
    const sized = renderDeck(deck, {
      now: NOW,
      imageUrl: (s) => (s.kind === 'url' ? s.url : `/media/${s.key}`),
      imageSrcset: (s) => (s.kind === 'url' ? null : `/media/${s.key}?w=640 640w`),
    });
    expect(sized).toMatch(/srcset="\/media\/[^"]+\?w=640 640w" sizes="100vw"/);
    expect(html).not.toContain('srcset');
  });
});
