// The day itself (M34) as the presentation draws it: the programme in the countdown's place on the
// day, “now” and “next”, and nothing of it before or after the day, or while a moment is covered.
import { DEFAULT_SETTINGS, presentDeck, zonedToInstant, type Deck } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { renderEmbed } from './embed';
import { inShort } from './format';
import { renderDeck } from './render';

const CPH = 'Europe/Copenhagen';
const at = (local: string) => zonedToInstant(local, CPH);

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing in the test data');
  return value;
}

const deck: Deck = {
  id: 'wedding',
  name: 'Linden summer',
  slug: 'linden',
  enabled: true,
  showOnDashboard: true,
  access: 'link',
  order: 'chronological',
  theme: {},
  events: [
    {
      id: 'day',
      localDateTime: '2027-06-12T14:00',
      timeZone: CPH,
      headline: 'Mira & Jonas say yes',
      visible: true,
      images: [],
      programme: {
        from: '08:00',
        items: [
          { id: 'p1', time: '14:00', title: 'Ceremony', place: 'Linden Chapel' },
          { id: 'p2', time: '16:30', title: 'Dinner', text: 'Long tables <under> the trees' },
          { id: 'p3', time: '21:00', title: 'First dance' },
        ],
      },
    },
  ],
};

const imageUrl = () => null;
const html = (now: number) =>
  renderDeck(presentDeck(deck, DEFAULT_SETTINGS, now), { now, imageUrl });
const section = (page: string) => /<section class="dm-moment[^]*?<\/section>/.exec(page)?.[0] ?? '';

describe('a moment on its day', () => {
  it('counts down before the programme’s start', () => {
    const page = section(html(at('2027-06-12T07:59')));
    expect(page).toContain('data-state="counting"');
    expect(page).toContain(`data-day-start="${String(at('2027-06-12T08:00'))}"`);
    expect(page).toContain(`data-day-end="${String(at('2027-06-13T00:00'))}"`);
  });

  it('shows the programme from its start, with the next item and the time to it', () => {
    const page = section(html(at('2027-06-12T12:20')));
    expect(page).toContain('data-state="day"');
    expect(page).toMatch(/class="dm-item is-next"[^]*?Ceremony[^]*?Next · in 1 h 40 min/);
    expect(page).toContain('Linden Chapel');
    expect(page).toContain('Long tables &lt;under&gt; the trees');
  });

  it('marks the item happening, fades past ones and names the next', () => {
    const page = section(html(at('2027-06-12T17:00')));
    expect(page).toMatch(/class="dm-item is-past"[^]*?Ceremony/);
    expect(page).toMatch(/class="dm-item is-now"[^]*?aria-current="time"[^]*?Dinner[^]*?>Now</);
    expect(page).toMatch(/class="dm-item is-next"[^]*?First dance[^]*?Next · in 4 h/);
    // The “All moments” list says which moment is on its day.
    const two: Deck = {
      ...deck,
      events: [
        ...deck.events,
        {
          ...must(deck.events[0]),
          id: 'later',
          localDateTime: '2027-07-01T10:00',
          programme: undefined,
        },
      ],
    };
    const t = at('2027-06-12T17:00');
    expect(renderDeck(presentDeck(two, DEFAULT_SETTINGS, t), { now: t, imageUrl })).toContain(
      '12 Jun · today</span>',
    );
  });

  it('is the countdown’s arrival again once the day is over', () => {
    expect(section(html(at('2027-06-13T00:00')))).toContain('data-state="arrived"');
  });

  it('shows only now and next in an embed', () => {
    const t = at('2027-06-12T17:00');
    const [event] = presentDeck(deck, DEFAULT_SETTINGS, t).events;
    if (!event) throw new Error('No moment');
    const card = renderEmbed(event, {
      now: t,
      imageUrl,
      size: 'card',
      style: 'dark',
      deckName: deck.name,
      href: '/d/linden/day',
      creditHref: null,
    });
    expect(card).toContain('data-state="day"');
    expect(card).toMatch(/is-now[^]*?Dinner/);
  });

  it('carries nothing of the programme while the moment is covered', () => {
    const covered: Deck = {
      ...deck,
      events: deck.events.map((e) => ({
        ...e,
        reveal: { localDateTime: '2027-06-12T18:00', timeZone: CPH },
      })),
    };
    const t = at('2027-06-12T15:00');
    const page = renderDeck(presentDeck(covered, DEFAULT_SETTINGS, t), { now: t, imageUrl });
    expect(page).not.toMatch(/Ceremony|Dinner|Linden Chapel|data-day-|dm-items/);
  });
});

describe('inShort', () => {
  it('reads the time to the next item at a glance', () => {
    const t = at('2027-06-12T12:00');
    expect(inShort(t + 30_000, t)).toBe('in a minute');
    expect(inShort(t + 25 * 60_000, t)).toBe('in 25 min');
    expect(inShort(t + 120 * 60_000, t)).toBe('in 2 h');
    expect(inShort(t + 125 * 60_000, t)).toBe('in 2 h 05 min');
  });
});
