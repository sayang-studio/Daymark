// Tests for rendering a deck.
import {
  DEFAULT_THEME,
  resolveTheme,
  type PresentedDeck,
  type PresentedEvent,
} from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { agoWords, arrivedAgo, formatDate, formatDay, formatWhen, inWords } from './format';
import {
  countdownDigits,
  countdownLabel,
  countdownView,
  deckFonts,
  esc,
  renderDeck,
  themeStyle,
} from './render';
import { DECK_CSS } from './styles';

const at = (iso: string) => Date.parse(iso);
const NOW = at('2026-12-04T12:00:00Z');

const event = (over: Partial<PresentedEvent>): PresentedEvent => ({
  id: 'e',
  instant: at('2027-01-01T00:00:00+01:00'),
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  until: null,
  repeat: null,
  years: null,
  template: null,
  eyebrow: 'Aalborg · New Year’s Eve',
  headline: 'Counting down to midnight, together',
  arrivalText: 'Happy new year',
  route: null,
  images: [],
  theme: DEFAULT_THEME,
  memory: null,
  past: false,
  covered: false,
  revealedAt: null,
  programme: null,
  ...over,
});

const deck: PresentedDeck = {
  name: 'Winter, worth waiting for',
  description: '',
  backdrop: null,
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
          credit: {
            provider: 'unsplash',
            name: 'Ola <Nord>',
            url: 'https://unsplash.com/@olanord?utm_source=daymark&utm_medium=referral',
          },
          video: null,
        },
        {
          source: { kind: 'upload', key: 'u/x.jpg' },
          focus: { x: 0.5, y: 0.5 },
          alt: '',
          credit: null,
          video: null,
        },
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
    expect(html).toMatch(
      /class="dm-moment dm-cd-full dm-tr-fade dm-kb dm-kb-standard is-active" id="moment-2"/,
    );
  });

  it('dims the arrow that has nowhere to go: neither in the middle, up on the first, down on the last', () => {
    const arrows = (h: string) => h.match(/<div class="dm-arrows">.*?<\/div>/)?.[0] ?? '';
    expect(arrows(html)).not.toContain('aria-disabled');
    const first = arrows(renderDeck({ ...deck, opening: 0 }, { now: NOW, imageUrl: () => null }));
    expect(first).toMatch(/data-go="prev"[^>]*aria-disabled="true"/);
    expect(first).not.toMatch(/data-go="next"[^>]*aria-disabled/);
    const last = arrows(renderDeck({ ...deck, opening: 2 }, { now: NOW, imageUrl: () => null }));
    expect(last).toMatch(/data-go="next"[^>]*aria-disabled="true"/);
    expect(last).not.toMatch(/data-go="prev"[^>]*aria-disabled/);
  });

  it('shows the arrival for a moment that has passed', () => {
    expect(html).toMatch(/id="moment-1"[^>]*data-state="arrived"/);
    expect(html).toContain('<p class="dm-arrived">We are home</p>');
    expect(html).toContain('Arrived 13 days ago</span> · <span data-date>Fri 20 Nov 2026</span>');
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

  it('credits a photograph from a provider behind an info button, with links to both', () => {
    expect(html).toContain(
      '<details class="dm-credit"><summary aria-label="Photo credits (Photo · Unsplash)"><span aria-hidden="true">Photo · Unsplash</span>',
    );
    expect(html).toContain(
      '<li>Photo by <a href="https://unsplash.com/@olanord?utm_source=daymark&amp;utm_medium=referral" target="_blank" rel="noopener noreferrer">Ola &lt;Nord&gt;</a> on <a href="https://unsplash.com/?utm_source=daymark&amp;utm_medium=referral"',
    );
    expect(html.match(/class="dm-credit"/g)).toHaveLength(1);
  });

  it('shows a kiosk’s credits open, since nobody is there to press', () => {
    const kiosk = renderDeck(deck, {
      now: NOW,
      imageUrl: (s) => (s.kind === 'url' ? s.url : null),
      kiosk: { seconds: 20, version: 'v', poll: '/k' },
    });
    expect(kiosk).toContain('<details class="dm-credit" open>');
  });

  it('marks a past moment, so its photographs step back', () => {
    const past = renderDeck(
      { ...deck, opening: 0, events: [event({ past: true })] },
      { now: NOW, imageUrl: () => null },
    );
    expect(past).toMatch(/class="dm-moment[^"]*"[^>]* data-past /);
    expect(html).not.toContain(' data-past ');
  });

  it('draws the route with its stop, and applies the theme', () => {
    expect(html).toContain('aria-label="From AAL via AMS to LIS"');
    expect(html).toContain('<span class="dm-via">AMS</span>');
    expect(html).toMatch(
      /class="dm-moment dm-cd-full dm-tr-fade" id="moment-3"[^>]*--dm-accent:#112233/,
    );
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

describe('the scrim (M28)', () => {
  it('is at least as dark as the contrast test assumes where the words sit', () => {
    expect(DECK_CSS).toContain('rgb(var(--dm-ink) / 0.52) 55%');
    expect(DECK_CSS).toContain('rgb(var(--dm-ink) / 0.78) 80%');
  });
});

describe('themes', () => {
  const winter = resolveTheme({ preset: 'winter' });
  const party = resolveTheme({ preset: 'party', kenBurns: false });
  const themed: PresentedDeck = {
    name: 'Themes',
    description: '',
    backdrop: null,
    opening: 0,
    events: [event({ id: 'a', theme: winter }), event({ id: 'b', theme: party })],
  };

  it('sets each moment’s tokens, fonts and motion, and the header from the opening one', () => {
    const html = renderDeck(themed, { now: NOW, imageUrl: () => null });
    expect(html).toMatch(/data-daymark-deck[^>]*--dm-ink:19 36 31;--dm-accent:#e46a6a/);
    expect(html).toMatch(/dm-tr-slow dm-kb dm-kb-subtle is-active" id="moment-1"/);
    expect(html).toMatch(/dm-tr-bloom" id="moment-2"[^>]*--dm-accent:#ffd23f/);
    expect(html).toContain('--dm-display:&#39;Playfair Display&#39;');
    expect(html).toContain('--dm-body:&#39;Nunito&#39;');
    expect(html).toContain('--dm-glow1:#2f5446');
  });

  it('keeps arrival words upright in a face without italics, and sets light numerals', () => {
    expect(themeStyle(party)).toContain('--dm-flourish:normal');
    expect(themeStyle(winter)).toContain('--dm-flourish:italic');
    expect(themeStyle(resolveTheme({ preset: 'quiet' }))).toContain(
      '--dm-digits:&#39;Inter&#39;, system-ui, -apple-system, &#39;Segoe UI&#39;, sans-serif;--dm-digits-weight:300',
    );
  });

  it('stops the bloom transition under reduced motion', () => {
    const reduced = DECK_CSS.slice(DECK_CSS.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.dm-tr-bloom .dm-slide { transform: none; }');
    expect(reduced).toMatch(
      /\.dm-tr-bloom \.dm-slide \{ transition: none; \}|\.dm-tr-bloom \.dm-slide[^{]*\{ transition: none; \}/,
    );
  });

  it('lists the fonts a deck uses, once each', () => {
    expect(deckFonts(themed)).toEqual(['playfair-display', 'montserrat', 'baloo-2', 'nunito']);
    expect(deckFonts({ ...themed, events: [] })).toEqual([]);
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

describe('video backgrounds (M27)', () => {
  const withVideo = (kind: 'loop' | 'live', formats: ('mp4' | 'webm')[]): PresentedDeck => ({
    ...deck,
    opening: 0,
    events: [
      event({
        id: 'v',
        images: [
          {
            source: { kind: 'upload', key: 'uploads/u/clip' },
            focus: { x: 0.3, y: 0.7 },
            alt: 'Waves at the pier',
            credit: null,
            video: { kind, seconds: 12, sizes: [960, 1920], formats },
          },
        ],
      }),
    ],
  });
  const options = {
    now: NOW,
    imageUrl: (s: { kind: string; key?: string; url?: string }) =>
      s.kind === 'url' ? (s.url ?? null) : `/media/${s.key ?? ''}`,
    videoUrl: (s: { kind: string; key?: string }, format: string, size: number) =>
      `/media/${s.key ?? ''}?f=${format}&w=${String(size)}`,
  };

  it('lays a muted, inline video over its poster that loads nothing by itself', () => {
    const out = renderDeck(withVideo('loop', ['mp4', 'webm']), options);
    expect(out).toContain(
      '<div class="dm-slide is-active" data-video="loop"><img src="/media/uploads/u/clip"',
    );
    expect(out).toMatch(
      /<video class="dm-video" muted playsinline [^>]*preload="none" aria-hidden="true"/,
    );
    expect(out).not.toMatch(/<video[^>]* autoplay/);
    expect(out).not.toMatch(/<source src=/);
    // WebM first, each with its small and large size.
    expect(out).toContain(
      '<source data-src="/media/uploads/u/clip?f=webm&amp;w=960" data-src-large="/media/uploads/u/clip?f=webm&amp;w=1920" type="video/webm"><source data-src="/media/uploads/u/clip?f=mp4&amp;w=960"',
    );
    expect(out).toMatch(/<video [^>]*style="--fx:30%;--fy:70%"><source/);
    expect(out).toContain(
      'data-pause-video aria-pressed="false" aria-label="Pause the background video" hidden',
    );
  });

  it('marks a Live Photo to play once', () => {
    expect(renderDeck(withVideo('live', ['mp4']), options)).toContain('data-video="live"');
  });

  it('shows the still alone where the page offers no video, as in embeds and previews', () => {
    const { videoUrl, ...stills } = options;
    void videoUrl;
    const out = renderDeck(withVideo('loop', ['mp4']), stills);
    expect(out).not.toContain('<video');
    expect(out).not.toContain('data-video');
    expect(out).not.toContain('data-pause-video');
    expect(html).not.toContain('data-pause-video');
  });

  it('hides every video and the pause button under reduced motion', () => {
    expect(DECK_CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.dm-video, \.dm-pausevideo \{ display: none; \}/,
    );
  });
});

describe('countdown layouts', () => {
  const left = (d: number, h: number, m: number, sec: number) =>
    NOW + (((d * 24 + h) * 60 + m) * 60 + sec) * 1000;

  it('gives every layout its numbers from one view', () => {
    expect(countdownView(left(42, 6, 12, 9), NOW)).toEqual({
      d: '42',
      h: '06',
      m: '12',
      s: '09',
      dayWord: 'days',
      big: '42',
      bigUnit: 'days to go',
      bigShort: 'days',
      clock: '06 : 12 : 09',
      words: 'In six weeks',
    });
  });

  it('keeps the last day moving: hours, then minutes', () => {
    expect(countdownView(left(1, 3, 0, 0), NOW)).toMatchObject({
      big: '1',
      bigUnit: 'day to go',
      dayWord: 'day',
    });
    expect(countdownView(left(0, 18, 30, 0), NOW)).toMatchObject({
      big: '18',
      bigUnit: 'hours to go',
    });
    expect(countdownView(left(0, 1, 0, 0), NOW)).toMatchObject({ big: '1', bigShort: 'hour' });
    expect(countdownView(left(0, 0, 41, 20), NOW)).toMatchObject({
      big: '42',
      bigUnit: 'minutes to go',
    });
    expect(countdownView(left(0, 0, 0, 20), NOW)).toMatchObject({
      big: '1',
      bigUnit: 'minute to go',
    });
  });

  it('writes the time left in words, rounder further away', () => {
    const s = (d: number, h = 0, m = 0) => ((d * 24 + h) * 60 + m) * 60;
    expect(inWords(s(800))).toBe('In two years');
    expect(inWords(s(400))).toBe('In a year');
    expect(inWords(s(150))).toBe('In five months');
    expect(inWords(s(42))).toBe('In six weeks');
    expect(inWords(s(13))).toBe('In 13 days');
    expect(inWords(s(9))).toBe('In nine days');
    expect(inWords(s(1, 5))).toBe('In a day');
    expect(inWords(s(0, 4, 30))).toBe('In four hours');
    expect(inWords(s(0, 1))).toBe('In an hour');
    expect(inWords(s(0, 0, 25))).toBe('In 25 minutes');
    expect(inWords(30)).toBe('In a minute');
    expect(inWords(0)).toBe('Now');
  });

  const one = (countdown: 'full' | 'days' | 'split' | 'words' | 'quiet') =>
    renderDeck(
      {
        ...deck,
        opening: 0,
        events: [
          event({
            instant: left(42, 6, 12, 9),
            route: { from: 'AAL', to: 'LIS' },
            theme: { ...DEFAULT_THEME, countdown },
          }),
        ],
      },
      { now: NOW, imageUrl: () => null },
    );

  it('renders only the chosen layout, each a timer with the same label and the route', () => {
    const label =
      'aria-label="42 days, 6 hours, 12 minutes until Counting down to midnight, together"';
    const cases = {
      full: '<span class="dm-num" data-cd="s">09</span>',
      days: '<span class="dm-big-num" data-cd="big">42</span><span class="dm-big-unit" data-cd="bigUnit">days to go</span>',
      split: '<span class="" data-cd="clock">06 : 12 : 09</span>',
      words: '<span class="" data-cd="words">In six weeks</span>',
      quiet:
        '<span class="dm-quiet-num" data-cd="big">42</span><span class="dm-quiet-unit" data-cd="bigShort">days</span>',
    } as const;
    for (const [layout, expected] of Object.entries(cases)) {
      const out = one(layout as keyof typeof cases);
      expect(out).toContain(`dm-moment dm-cd-${layout}`);
      expect(out).toContain(expected);
      expect(out.match(/role="timer"/g)).toHaveLength(1);
      expect(out).toContain(label);
      expect(out).toContain('aria-label="From AAL to LIS"');
    }
    expect(one('days')).not.toContain('data-cd="s"');
  });
});

describe('repeating moments', () => {
  const birthday = event({
    id: 'r',
    instant: at('2027-06-14T00:00:00+02:00'),
    localDateTime: '2027-06-14T00:00',
    until: at('2027-06-15T00:00:00+02:00'),
    repeat: { every: 'year', startYear: 1996, first: '2020-06-14T00:00' },
    years: 31,
    template: { eyebrow: '', headline: 'Ana <3 turns {years}', arrivalText: 'Happy {years}th' },
    eyebrow: '',
    headline: 'Ana <3 turns 31',
    arrivalText: 'Happy 31th',
  });
  const one = (e: PresentedEvent) => ({
    name: 'Birthdays',
    description: '',
    backdrop: null,
    opening: 0,
    events: [e],
  });

  it('carries what the browser needs to move on to the next year', () => {
    const html = renderDeck(one(birthday), { now: NOW, imageUrl: () => null });
    expect(html).toContain(
      `data-until="${String(at('2027-06-15T00:00:00+02:00'))}" data-first="2020-06-14T00:00" data-zone="Europe/Copenhagen" data-every="year" data-start-year="1996"`,
    );
    expect(html).toContain('Ana &lt;3 turns <span data-years>31</span>');
    expect(html).toContain('Happy <span data-years>31</span>th');
    expect(html).toContain('data-state="counting"');
  });

  it('shows the arrival on the day', () => {
    const html = renderDeck(one(birthday), {
      now: at('2027-06-14T09:00:00+02:00'),
      imageUrl: () => null,
    });
    expect(html).toContain('data-state="arrived"');
    expect(html).toContain('<span data-since>Arrived today</span>');
  });

  it('leaves the data out for a moment that happens once', () => {
    const html = renderDeck(one(event({})), { now: NOW, imageUrl: () => null });
    expect(html).not.toContain('data-until');
    expect(html).not.toContain('data-years');
  });
});

describe('add to calendar', () => {
  const calendar = {
    links: (e: PresentedEvent) => ({
      ics: `/d/winter/calendar/${e.id}.ics`,
      google: `https://calendar.google.com/calendar/render?text=${e.id}&a=1`,
      outlook: `https://outlook.live.com/calendar/0/action/compose?subject=${e.id}`,
    }),
    feed: 'https://daymark.example/d/winter/calendar.ics',
  };
  const withCalendar = renderDeck(deck, { now: NOW, imageUrl: () => null, calendar });

  it('is left out unless the page asks for it, as in previews and embeds', () => {
    expect(html).not.toContain('data-cal');
    expect(html).not.toContain('Add to calendar');
  });

  it('puts a labelled link in the header that works without a script, and a sheet with a panel per moment', () => {
    // The browser swaps it for a button that opens the sheet (calendar.ts).
    expect(withCalendar).toContain(
      '<a class="dm-ghost" data-cal href="/d/winter/calendar/b.ics" aria-label="Add to calendar">',
    );
    expect(withCalendar.match(/data-cal-for="/g)).toHaveLength(3);
    // Only the moment the deck opens on shows until the browser picks the one in view.
    expect(withCalendar).toContain('<div class="dm-cal-moment" data-cal-for="1">');
    expect(withCalendar).toContain('<div class="dm-cal-moment" data-cal-for="0" hidden>');
    expect(withCalendar).toContain('href="/d/winter/calendar/b.ics" download');
    expect(withCalendar).toContain(
      'href="https://calendar.google.com/calendar/render?text=b&amp;a=1" target="_blank" rel="noopener noreferrer"',
    );
    expect(withCalendar).toContain('Counting down to &lt;a week&gt; of sun');
  });

  it('offers the feed by webcal and as an address to paste', () => {
    expect(withCalendar).toContain('href="webcal://daymark.example/d/winter/calendar.ics">');
    expect(withCalendar).toContain('<span>https://daymark.example/d/winter/calendar.ics</span>');
    const noFeed = renderDeck(deck, {
      now: NOW,
      imageUrl: () => null,
      calendar: { ...calendar, feed: null },
    });
    expect(noFeed).not.toContain('webcal:');
    expect(noFeed).toContain('Download the event');
  });

  it('says when a repeating moment comes back and what Outlook adds', () => {
    const yearly = renderDeck(
      {
        ...deck,
        events: [event({ id: 'y', repeat: { every: 'year', first: '2020-01-01T00:00' } })],
        opening: 0,
      },
      { now: NOW, imageUrl: () => null, calendar },
    );
    expect(yearly).toContain(' · every year</p>');
    expect(yearly).toContain('Adds the next time only');
  });
});

describe('memories (M26)', () => {
  const memory = event({
    id: 'm',
    instant: at('2026-10-25T08:00:00Z'),
    headline: 'Lift off for Lisbon',
    arrivalText: 'We are off',
    memory: { days: 40, note: 'That rooftop <gold>', photos: 12 },
  });
  const html = renderDeck(
    { name: 'Lisbon', description: '', backdrop: null, opening: 0, events: [event({}), memory] },
    { now: NOW, imageUrl: () => null },
  );

  it('says how long ago instead of the arrival words, with the note and photos', () => {
    expect(html).toContain('data-state="memory"');
    expect(html).toContain('<p class="dm-ago">40 days ago</p>');
    expect(html).toContain('That rooftop &lt;gold&gt;');
    expect(html).toContain(' · 12 photos');
  });

  it('marks it in the dots and the list', () => {
    expect(html).toContain('aria-label="Go to Lift off for Lisbon, a memory"');
    expect(html).toContain('dm-dot dm-dot-memory');
    expect(html).toContain(' · a memory</span>');
  });

  it('says until when it is fresh: the next midnight in any of its moments’ zones', () => {
    // 12:00Z on 4 Dec: Copenhagen's next day starts at 23:00Z, Auckland's (UTC+13) at 11:00Z on
    // the 5th, Honolulu's (UTC-10) at 10:00Z on the 5th; the earliest counts.
    expect(html).toContain(`data-fresh-until="${String(at('2026-12-04T23:00:00Z'))}"`);
    const far = renderDeck(
      {
        name: 'Far away',
        description: '',
        backdrop: null,
        opening: 0,
        events: [
          event({ timeZone: 'Pacific/Honolulu' }),
          event({ id: 'n', timeZone: 'Pacific/Auckland' }),
        ],
      },
      { now: NOW, imageUrl: () => null },
    );
    expect(far).toContain(`data-fresh-until="${String(at('2026-12-05T10:00:00Z'))}"`);
  });

  it('hides the arrival and the countdown for a memory', () => {
    expect(DECK_CSS).toContain(".dm-moment[data-state='memory'] .dm-counting { display: none; }");
  });
});

describe('agoWords', () => {
  it('is quiet and rounder the longer ago', () => {
    expect([1, 40, 59, 92, 400, 800].map(agoWords)).toEqual([
      'Yesterday',
      '40 days ago',
      '59 days ago',
      'Three months ago',
      'A year ago',
      'Two years ago',
    ]);
  });
});

describe('the deck’s own photographs (M44)', () => {
  const photo = (url: string, alt = '') => ({
    source: { kind: 'url' as const, url },
    focus: { x: 0.5, y: 0.5 },
    alt,
    credit: null,
    video: null,
  });
  const withBackdrop: PresentedDeck = {
    name: 'Winter',
    description: '',
    backdrop: {
      images: [
        photo('https://example.com/fjord.jpg', 'Fjord'),
        photo('https://example.com/dusk.jpg'),
      ],
      theme: resolveTheme({ slideSeconds: 9, transition: 'slow' }),
    },
    opening: 0,
    events: [
      event({ id: 'a', headline: 'Birthday lunch' }),
      event({ id: 'b', headline: 'A week of sun', images: [photo('https://example.com/sun.jpg')] }),
      event({ id: 'c', headline: 'Covered', covered: true }),
    ],
  };
  const html = renderDeck(withBackdrop, {
    now: NOW,
    imageUrl: (s) => (s.kind === 'url' ? s.url : null),
  });

  it('draws one backdrop before the track, in the deck’s pace and cross-fade', () => {
    expect(html.match(/data-backdrop/g)).toHaveLength(1);
    expect(html.indexOf('data-backdrop')).toBeLessThan(html.indexOf('data-track'));
    expect(html).toContain(
      'class="dm-stage dm-deck-photos dm-tr-slow dm-kb dm-kb-standard" data-deck-photos data-slide-seconds="9"',
    );
    expect(html).toContain('alt="Fjord"');
  });

  it('lays a moment’s own photographs over it, shown while that moment is, and none in the moments', () => {
    expect(html).toContain('data-own="1"');
    expect(html).not.toContain('data-own="0"');
    expect(html).not.toContain('data-own="2"');
    expect(html.slice(html.indexOf('data-track'))).not.toContain('dm-slide');
    const opened = renderDeck(
      { ...withBackdrop, opening: 1 },
      { now: NOW, imageUrl: (s) => (s.kind === 'url' ? s.url : null) },
    );
    expect(opened).toMatch(/dm-own [^"]*is-shown" data-own="1"/);
  });

  it('keeps a covered moment’s doors in its own section, over the deck’s photographs', () => {
    expect(html).toContain('dm-stage dm-cover');
  });

  it('keeps the deck’s credits waiting behind a moment’s own, for when those fail (M44)', () => {
    const by = (name: string) => ({
      provider: 'pexels' as const,
      name,
      url: `https://www.pexels.com/@${name.toLowerCase()}`,
    });
    const credited = renderDeck(
      {
        ...withBackdrop,
        backdrop: {
          theme: resolveTheme({}),
          images: [{ ...photo('https://example.com/fjord.jpg'), credit: by('Lars') }],
        },
        events: [
          event({
            id: 'b',
            images: [{ ...photo('https://example.com/sun.jpg'), credit: by('Sol') }],
          }),
          event({ id: 'a' }),
        ],
      },
      { now: NOW, imageUrl: (s) => (s.kind === 'url' ? s.url : null) },
    );
    const [first, second] = credited.split('id="moment-2"');
    expect(first).toMatch(/<details class="dm-credit" data-credits="own">.*Sol/);
    expect(first).toMatch(/<details class="dm-credit" data-credits="deck" hidden>.*Lars/);
    // A moment without its own names the deck's alone.
    expect(second).toMatch(/<details class="dm-credit">.*Lars/);
    expect(second).not.toContain('data-credits');
  });

  it('leaves a deck without its own photographs as it was', () => {
    const plain = renderDeck(
      { ...withBackdrop, backdrop: null },
      { now: NOW, imageUrl: () => null },
    );
    expect(plain).not.toContain('data-backdrop');
    expect(plain).toContain('<div class="dm-stage"><div class="dm-fallback"></div></div>');
  });
});
