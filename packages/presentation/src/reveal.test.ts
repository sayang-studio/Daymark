// Reveals (M25) as the presentation draws them: the cover, the doors that open once, and the
// embed and calendar sheet of a covered moment. Nothing of the moment may reach the HTML.
import { DEFAULT_SETTINGS, presentDeck, type Deck } from '@daymark/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reloadForReveal, revealReload } from './browser';
import { calendarSheet } from './calendar';
import { renderEmbed } from './embed';
import { esc, renderDeck } from './render';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const REVEAL = Date.parse('2026-12-18T06:00:00Z');

const deck: Deck = {
  id: 'advent',
  name: 'Advent at the cabin',
  slug: 'advent',
  enabled: true,
  showOnDashboard: true,
  access: 'link',
  order: 'chronological',
  theme: { preset: 'winter' },
  events: [
    {
      id: 'door-17',
      localDateTime: '2026-12-17T07:00',
      timeZone: 'Europe/Copenhagen',
      reveal: { localDateTime: '2026-12-05T07:00', timeZone: 'Europe/Copenhagen' },
      headline: 'Gingerbread at Gran’s',
      visible: true,
      images: [],
    },
    {
      id: 'door-18',
      localDateTime: '2026-12-18T07:00',
      timeZone: 'Europe/Copenhagen',
      reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
      eyebrow: 'SECRET-EYEBROW',
      headline: 'SECRET-HEADLINE',
      arrivalText: 'SECRET-ARRIVAL',
      route: { from: 'Home', to: 'SECRET-PLACE' },
      visible: true,
      images: [
        { id: 'i1', source: { kind: 'upload', key: 'u/1/SECRET-KEY.jpg' }, alt: 'SECRET-ALT' },
      ],
    },
  ],
};

const imageUrl = (s: { kind: string; key?: string; url?: string }) =>
  s.kind === 'url' ? (s.url ?? null) : `/media/${s.key ?? ''}`;

describe('a covered moment', () => {
  const presented = presentDeck(deck, DEFAULT_SETTINGS, NOW);
  const html = renderDeck(presented, { now: NOW, imageUrl });

  it('shows the doors, when it opens and a countdown to that, and nothing of its own', () => {
    expect(html).not.toMatch(/SECRET/);
    // Not even its id, which the other moments carry for their addresses.
    expect(html).toContain('data-id="door-17"');
    expect(html).not.toContain('door-18');
    const section = /<section class="dm-moment dm-covered[^]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(section).toContain(`data-instant="${String(REVEAL)}"`);
    expect(section).toContain('data-covered');
    expect(section).toContain('<span class="dm-seal">18</span>');
    expect(section).toContain('<p class="dm-eyebrow">A surprise</p>');
    expect(section).toContain('Revealed on 18 December</h2>');
    expect(section).toContain('until the reveal');
    expect(section).toContain('Opening…');
    expect(html).toContain('Revealed on 18 Dec</span>');
  });

  it('keeps it out of the calendar sheet until then', () => {
    const sheet = calendarSheet(
      presented.events,
      0,
      {
        links: () => ({ ics: 'x.ics', google: 'https://g', outlook: 'https://o' }),
        feed: null,
      },
      esc,
    );
    const panel = /data-cal-for="1"[^]*?<\/div>/.exec(sheet)?.[0] ?? '';
    expect(panel).toContain('It can go in a calendar once it is revealed.');
    expect(panel).not.toContain('x.ics');
  });

  it('embeds as a cover too', () => {
    const covered = presented.events.find((e) => e.id === 'door-18');
    if (!covered) throw new Error('no covered moment');
    const embed = renderEmbed(covered, {
      now: NOW,
      size: 'card',
      style: 'dark',
      imageUrl,
      deckName: deck.name,
      href: 'https://daymark.example/d/advent/door-18',
      creditHref: null,
    });
    expect(embed).not.toMatch(/SECRET|<img/);
    expect(embed).toContain('data-covered');
    expect(embed).toContain('dm-embed-cover');
    expect(embed).toContain('Revealed on 18 December');
  });
});

describe('the calendar button of a deck opening on a cover', () => {
  it('has no file to link to', () => {
    const presented = presentDeck({ ...deck, events: deck.events.slice(1) }, DEFAULT_SETTINGS, NOW);
    const links = () => ({ ics: '/never.ics', google: '', outlook: '' });
    const html = renderDeck(presented, { now: NOW, imageUrl, calendar: { links, feed: null } });
    expect(html).toContain('<button type="button" class="dm-ghost" data-cal ');
    expect(html).not.toContain('/never.ics');
  });
});

describe('a moment that was covered', () => {
  it('carries closed doors for the browser to open once', () => {
    const presented = presentDeck(deck, DEFAULT_SETTINGS, NOW);
    const html = renderDeck(presented, { now: NOW, imageUrl });
    const section =
      /<section class="dm-moment dm-cd[^"]*"[^>]*data-revealed="door-17"[^]*?<\/section>/.exec(
        html,
      )?.[0] ?? '';
    expect(section).toContain('<div class="dm-veil" aria-hidden="true">');
    expect(section).toContain('Gingerbread at Gran’s');
  });

  it('has no doors when it was never covered', () => {
    const plain = presentDeck(
      { ...deck, events: deck.events.map((e) => ({ ...e, reveal: undefined })) },
      DEFAULT_SETTINGS,
      NOW,
    );
    const html = renderDeck(plain, { now: NOW, imageUrl });
    expect(html).not.toContain('dm-veil');
    expect(html).not.toContain('data-revealed');
  });
});

describe('reloading for a reveal', () => {
  it('waits longer each time the cover is still there, up to ten minutes', () => {
    // The browser's clock is an hour ahead of the server's: it asks again and again meanwhile.
    let last = revealReload(null, NOW);
    const loads = [0];
    for (let s = 1; s <= 3600; s += 1) {
      const next = revealReload(last, NOW + s * 1000);
      if (!next) continue;
      last = next;
      loads.push(s / 60);
    }
    expect(loads).toEqual([0, 1, 3, 7, 15, 25, 35, 45, 55]);
  });

  it('starts over for a reveal long after the last one', () => {
    const last = { at: NOW, wait: 600_000 };
    expect(revealReload(last, NOW + 3600_000)).toEqual({ at: NOW + 3600_000, wait: 60_000 });
    // A clock set back mustn't hold it up either.
    expect(revealReload(last, NOW - 5000)).toEqual({ at: NOW - 5000, wait: 60_000 });
  });

  describe('in one tab', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('asks again by itself when it was too soon, and once the browser is back online', () => {
      vi.useFakeTimers({ now: NOW });
      const kept = new Map<string, string>();
      const loads: number[] = [];
      let online: () => void = () => undefined;
      const net = { onLine: true };
      vi.stubGlobal('navigator', net);
      vi.stubGlobal('sessionStorage', {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => kept.set(k, v),
      });
      vi.stubGlobal('window', {
        setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
        addEventListener: (_: string, f: () => void) => (online = f),
      });
      // Each load finds the cover still there, and asks once, as the page does.
      vi.stubGlobal('location', {
        reload: () => {
          loads.push(Math.round((Date.now() - NOW) / 60_000));
          reloadForReveal();
        },
      });
      reloadForReveal();
      vi.advanceTimersByTime(3600_000);
      expect(loads).toEqual([0, 1, 3, 7, 15, 25, 35, 45, 55]);

      net.onLine = false;
      vi.advanceTimersByTime(3600_000);
      const before = loads.length;
      net.onLine = true;
      online();
      vi.advanceTimersByTime(2000);
      expect(loads.length).toBe(before + 1);
    });
  });
});
