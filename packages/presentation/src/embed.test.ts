// Tests for embeds.
import {
  DEFAULT_THEME,
  THEMES,
  blend,
  contrastRatio,
  resolveTheme,
  type PresentedEvent,
} from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { EMBED_CSS, renderEmbed, renderEmbedMissing, type EmbedRenderOptions } from './embed';

const NOW = Date.parse('2026-12-04T12:00:00Z');

const event: PresentedEvent = {
  id: 'fado',
  instant: Date.parse('2027-03-14T19:00:00+01:00'),
  localDateTime: '2027-03-14T19:00',
  timeZone: 'Europe/Lisbon',
  until: null,
  repeat: null,
  years: null,
  template: null,
  memory: null,
  past: false,
  eyebrow: '',
  headline: 'Fado night <in Alfama>',
  arrivalText: 'Tonight',
  route: null,
  images: [
    {
      source: { kind: 'url', url: 'https://images.example.com/alfama.jpg?a=1&b=2' },
      focus: { x: 0.25, y: 0.6 },
      alt: 'Rooftops of Alfama',
      credit: null,
      video: null,
    },
  ],
  theme: DEFAULT_THEME,
  covered: false,
  revealedAt: null,
  programme: null,
};

const options: EmbedRenderOptions = {
  now: NOW,
  size: 'card',
  style: 'dark',
  imageUrl: (s) => (s.kind === 'url' ? s.url : null),
  deckName: 'Lisbon & back',
  href: 'https://daymark.example/d/lisbon/fado',
  creditHref: 'https://daymark.example/',
};

describe('renderEmbed', () => {
  it('shows the photograph, the deck’s name, the headline and a live countdown', () => {
    const html = renderEmbed(event, options);
    expect(html).toContain('data-daymark-embed');
    expect(html).toContain(
      'class="dm-embed dm-embed-card dm-embed-dark dm-cd-full dm-embed-drift"',
    );
    expect(html).toContain('src="https://images.example.com/alfama.jpg?a=1&amp;b=2"');
    expect(html).toContain('style="--fx:25%;--fy:60%"');
    expect(html).toContain('<p class="dm-embed-eyebrow">Lisbon &amp; back</p>');
    expect(html).toContain('Fado night &lt;in Alfama&gt;');
    expect(html).toContain('data-cd="d">100<');
    expect(html).toContain('role="timer"');
    expect(html).toContain('data-state="counting"');
  });

  it('links to the moment and to Daymark in a new tab, or leaves the credit out', () => {
    const html = renderEmbed(event, options);
    expect(html).toMatch(
      /href="https:\/\/daymark\.example\/d\/lisbon\/fado" target="_blank" rel="noopener">Open the countdown/,
    );
    expect(html).toContain('class="dm-embed-credit" href="https://daymark.example/"');
    expect(renderEmbed(event, { ...options, creditHref: null })).not.toContain('dm-embed-credit');
  });

  it('credits a photograph from Unsplash or Pexels, as they ask (M29)', () => {
    const credited = {
      ...event,
      images: [
        {
          ...(event.images[0] as PresentedEvent['images'][number]),
          credit: {
            provider: 'unsplash' as const,
            name: 'Ines <Rocha>',
            url: 'https://unsplash.com/@ines?utm_source=daymark&utm_medium=referral',
          },
        },
      ],
    };
    for (const size of ['card', 'banner', 'square'] as const) {
      const html = renderEmbed(credited, { ...options, size });
      expect(html).toContain(
        'class="dm-embed-photo-credit">Photo by <a href="https://unsplash.com/@ines',
      );
      expect(html).toContain('Ines &lt;Rocha&gt;');
      expect(html).toContain('>Unsplash<');
      // The photographer's credit takes the Daymark link's place.
      expect(html).not.toContain('class="dm-embed-credit"');
    }
    // A narrow banner has no room: the photograph gives way to the gradient.
    expect(EMBED_CSS).toContain('.dm-embed-banner .dm-embed-credited img{display:none}');
    // A long name wraps rather than running off a square's edge (the foot's links don't wrap).
    expect(EMBED_CSS).toMatch(/\.dm-embed-photo-credit a\{[^}]*white-space:normal/);
    // The deck's photograph (M44) brings its own credit.
    const fallback = renderEmbed(
      { ...event, images: [] },
      { ...options, fallbackImage: credited.images[0] ?? null },
    );
    expect(fallback).toContain('Photo by <a href="https://unsplash.com/@ines');
  });

  it('takes the moment’s eyebrow over the deck’s name, its theme and its layout', () => {
    const quiet = resolveTheme({ preset: 'winter', countdown: 'quiet', kenBurns: false });
    const html = renderEmbed(
      { ...event, eyebrow: 'Lisbon · March', theme: quiet },
      {
        ...options,
        size: 'banner',
        style: 'light',
      },
    );
    expect(html).toContain('<p class="dm-embed-eyebrow">Lisbon · March</p>');
    expect(html).toContain('class="dm-embed dm-embed-banner dm-embed-light dm-cd-quiet"');
    expect(html).toContain('dm-quiet-num');
    expect(html).toMatch(/class="dm-embed-theme" style="--dm-ink:19 36 31/);
  });

  it('shows the arrival once the moment is here, and a ground without a photograph', () => {
    const html = renderEmbed({ ...event, images: [] }, { ...options, now: event.instant + 60_000 });
    expect(html).toContain('data-state="arrived"');
    expect(html).toContain('dm-embed-fallback');
    expect(html).toContain('Tonight');
  });
});

describe('a memory in an embed (M26)', () => {
  it('says how long ago its day was, as the deck does', () => {
    const html = renderEmbed(
      { ...event, past: true, memory: { days: 40, note: 'What a night', photos: 3 } },
      { ...options, now: event.instant + 40 * 86_400_000 },
    );
    expect(html).toContain('<p class="dm-arrived">40 days ago</p>');
    expect(html).toContain('<span data-date>Sun 14 Mar 2027</span>');
    expect(html).not.toContain('Tonight');
    expect(html).not.toContain('data-since');
  });
});

describe('renderEmbedMissing', () => {
  it('says only that the countdown isn’t available', () => {
    const html = renderEmbedMissing({ size: 'square', style: 'light' });
    expect(html).toContain('dm-embed-square dm-embed-light dm-embed-missing');
    expect(html).toContain('This countdown isn’t available.');
    expect(html).not.toContain('data-daymark-embed');
  });
});

describe('embed styles', () => {
  it('stop the photograph’s drift under reduced motion', () => {
    const reduced = EMBED_CSS.slice(EMBED_CSS.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.dm-embed-drift .dm-embed-photo img{animation:none}');
  });
});

describe('the light style', () => {
  it('keeps words and labels at 4.5:1 on every theme’s light ground', () => {
    // Light sets text in the theme's ink, labels in ink at 78 %, on the theme's text colour.
    expect(EMBED_CSS).toContain('--dm-label:rgb(var(--dm-ink) / .78)');
    for (const preset of THEMES) {
      const { ink, text } = resolveTheme({ preset: preset.id });
      const rgb = (c: number[]) =>
        `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
      expect(contrastRatio(ink, text), preset.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(rgb(blend(ink, 0.78, text)), text), preset.id).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
});
