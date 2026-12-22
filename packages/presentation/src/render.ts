// Renders a deck to HTML on the server: pure, given `now`, with every value escaped.
import type {
  ImageSource,
  PresentedBackdrop,
  PresentedDeck,
  PresentedEvent,
  PresentedImage,
  Theme,
  Video,
} from '@daymark/core';
import { fontStack, hasItalic, type FontId } from '@daymark/core/fonts';
import { YEARS_TOKEN } from '@daymark/core/recurrence';
import { programmeState } from '@daymark/core/programme';
import { revealedOn } from '@daymark/core/reveal';
import { nextDayStart } from '@daymark/core/share';
import { themeFonts, themePreset } from '@daymark/core/themes';
import { countdown } from '@daymark/core/time';

import { calendarButton, calendarSheet, type CalendarOptions } from './calendar';
import {
  guestBookButton,
  guestBookSheet,
  guestPhotoLink,
  type GuestBookOptions,
  type GuestPhotoOptions,
} from './guestbook';
import { remindButton, remindSheet, type ReminderOptions } from './remind';
import {
  agoWords,
  arrivedAgo,
  formatDate,
  formatDay,
  formatWhen,
  inShort,
  inWords,
  pad2,
} from './format';

export type RenderOptions = {
  /** The time the page is rendered at; the browser takes over from its own clock. */
  now: number;
  /** Where an image is served from, or `null` to leave it out. */
  imageUrl: (source: ImageSource) => string | null;
  /** The sizes an image comes in, as a `srcset`; the browser picks one for the screen. */
  imageSrcset?: (source: ImageSource) => string | null;
  /**
   * Where a stored size of an image's video is served from (M27); without it, or `null`, the
   * image shows as a still.
   */
  videoUrl?: (source: ImageSource, format: Video['formats'][number], size: number) => string | null;
  /** Fills its container instead of the viewport, as in the editor's preview. */
  embedded?: boolean;
  /** Where “Made with Daymark” points; left out when `null`. */
  homeHref?: string | null;
  /** “Add to calendar” for each moment; left out when `null`, as in previews and embeds. */
  calendar?: CalendarOptions | null;
  /** The bell (M24), for a deck shared by link; left out when `null`. */
  reminders?: ReminderOptions | null;
  /** TV and kiosk mode (M36): no controls; the script moves on by itself. */
  kiosk?: KioskOptions | null;
  /**
   * Where “Report this deck” leads (M38): the management app's report form, which asks visitors
   * to sign in. Left out when `null`, as for the deck's members, previews and embeds.
   */
  reportHref?: string | null;
  /** The guest book (M32), while the instance and the deck allow it; left out when `null`. */
  guestBook?: GuestBookOptions | null;
  /** “Add photos” (M33), while the instance and the deck take photos from guests. */
  guestPhotos?: GuestPhotoOptions | null;
};

/** What a kiosk's script needs (M36), carried on the deck's element. */
export type KioskOptions = {
  /** How long each moment shows before the next. */
  seconds: number;
  /** The version of the deck this page was drawn from. */
  version: string;
  /** Where to ask for the deck's current version. */
  poll: string;
};

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for HTML content and quoted attributes. */
export function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** The custom properties a theme sets, on a moment and on the deck's header and controls. */
export const THEME_PROPERTIES = [
  '--dm-ink',
  '--dm-accent',
  '--dm-accent-soft',
  '--dm-text',
  '--dm-label',
  '--dm-scrim',
  '--dm-display',
  '--dm-body',
  '--dm-digits',
  '--dm-digits-weight',
  '--dm-flourish',
  '--dm-glow1',
  '--dm-glow2',
  '--dm-glow3',
] as const;

const rgbTriple = (hex: string) =>
  [1, 3, 5].map((i) => String(parseInt(hex.slice(i, i + 2), 16))).join(' ');

/**
 * A theme as an inline style. Every value comes from the theme schema (hex colours, a number,
 * fonts from a fixed list), so nothing here needs escaping beyond what `esc` does for quotes.
 */
export function themeStyle(t: Theme): string {
  const glow = themePreset(t.preset).glow;
  const props: Record<(typeof THEME_PROPERTIES)[number], string> = {
    '--dm-ink': rgbTriple(t.ink),
    '--dm-accent': t.accent,
    '--dm-accent-soft': t.accentSoft,
    '--dm-text': t.text,
    '--dm-label': t.label,
    '--dm-scrim': String(t.scrim),
    '--dm-display': fontStack(t.display),
    '--dm-body': fontStack(t.body),
    '--dm-digits': fontStack(t.digits === 'display' ? t.display : t.body),
    '--dm-digits-weight': t.digits === 'light' ? '300' : '500',
    '--dm-flourish': hasItalic(t.display) ? 'italic' : 'normal',
    '--dm-glow1': glow[0],
    '--dm-glow2': glow[1],
    '--dm-glow3': glow[2],
  };
  return esc(
    Object.entries(props)
      .map(([k, v]) => `${k}:${v}`)
      .join(';'),
  );
}

/** The classes for a theme's motion: how photos cross-fade and drift. */
function motionClasses(t: Theme): string {
  return `dm-tr-${t.transition}${t.kenBurns ? ` dm-kb dm-kb-${t.kenBurnsStrength}` : ''}`;
}

/** Every font the deck's moments use, so a page loads those and no others. */
export function deckFonts(deck: PresentedDeck): FontId[] {
  return [...new Set(deck.events.flatMap((event) => themeFonts(event.theme)))];
}

const ICON = {
  flag: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  list: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  pause:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  close:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  plane:
    '<svg class="dm-plane" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" transform="rotate(90 12 12)"/></svg>',
};

const UNITS = [
  { key: 'd', long: 'Days', short: 'Days' },
  { key: 'h', long: 'Hours', short: 'Hours' },
  { key: 'm', long: 'Minutes', short: 'Min' },
  { key: 's', long: 'Seconds', short: 'Sec' },
] as const;

/** The numbers shown for each unit: days unpadded, the rest two digits. */
export function countdownDigits(
  target: number,
  now: number,
): Record<'d' | 'h' | 'm' | 's', string> {
  const c = countdown(target, now);
  return { d: String(c.days), h: pad2(c.hours), m: pad2(c.minutes), s: pad2(c.seconds) };
}

/** Every number and phrase any countdown layout shows, by the key its element carries. */
export type CountdownView = Record<
  'd' | 'h' | 'm' | 's' | 'dayWord' | 'big' | 'bigUnit' | 'bigShort' | 'clock' | 'words',
  string
>;

/**
 * What each layout shows at `now`. `big` is the one number of the days-only and quiet layouts:
 * days, then hours on the last day, then minutes in the last hour, so the last day still moves.
 */
export function countdownView(target: number, now: number): CountdownView {
  const c = countdown(target, now);
  const minutes = Math.ceil(c.totalSeconds / 60);
  const [big, unit, units] =
    c.days >= 1
      ? [c.days, 'day', 'days']
      : c.hours >= 1
        ? [c.hours, 'hour', 'hours']
        : [minutes, 'minute', 'minutes'];
  const word = big === 1 ? unit : units;
  return {
    ...countdownDigits(target, now),
    dayWord: c.days === 1 ? 'day' : 'days',
    big: String(big),
    bigUnit: `${word} to go`,
    bigShort: word,
    clock: `${pad2(c.hours)} : ${pad2(c.minutes)} : ${pad2(c.seconds)}`,
    words: inWords(c.totalSeconds),
  };
}

/** What a screen reader hears for the countdown. */
export function countdownLabel(target: number, now: number, headline: string): string {
  const c = countdown(target, now);
  const n = (v: number, unit: string) => `${String(v)} ${unit}${v === 1 ? '' : 's'}`;
  return `${n(c.days, 'day')}, ${n(c.hours, 'hour')}, ${n(c.minutes, 'minute')} until ${headline}`;
}

/**
 * The owner's words as HTML. When a count fills `{years}`, each number gets its own element, so
 * the browser can count on when the moment moves to its next year.
 */
export function words(
  event: PresentedEvent,
  key: 'eyebrow' | 'headline' | 'arrivalText',
  fallback = '',
): string {
  const template = event.template?.[key];
  if (!template || event.years === null) return esc(event[key] || fallback);
  return template
    .split(YEARS_TOKEN)
    .map(esc)
    .join(`<span data-years>${String(event.years)}</span>`);
}

/** What the browser needs to move a repeating moment on to its next time. */
export function repeatData(event: PresentedEvent): string {
  const { repeat, until } = event;
  if (!repeat || until === null) return '';
  return ` data-until="${String(until)}" data-first="${esc(repeat.first)}" data-zone="${esc(event.timeZone)}" data-every="${repeat.every}"${repeat.startYear === undefined ? '' : ` data-start-year="${String(repeat.startYear)}"`}`;
}

function slides(
  list: readonly PresentedImage[],
  eager: boolean,
  imageUrl: RenderOptions['imageUrl'],
  imageSrcset: RenderOptions['imageSrcset'],
  videoUrl: RenderOptions['videoUrl'],
) {
  const images = list.flatMap((image) => {
    const url = imageUrl(image.source);
    return url ? [{ ...image, url, srcset: imageSrcset?.(image.source) ?? null }] : [];
  });
  if (images.length === 0) return '<div class="dm-fallback"></div>';
  return images
    .map((image, i) => {
      const fx = `${String(Math.round(image.focus.x * 1000) / 10)}%`;
      const fy = `${String(Math.round(image.focus.y * 1000) / 10)}%`;
      const loading = eager && i === 0 ? 'eager' : 'lazy';
      const clip =
        image.video && videoUrl ? videoHtml(image.source, image.video, videoUrl, fx, fy) : '';
      return `<div class="dm-slide${i === 0 ? ' is-active' : ''}"${clip ? ` data-video="${image.video?.kind ?? 'loop'}"` : ''}><img src="${esc(image.url)}"${image.srcset ? ` srcset="${esc(image.srcset)}" sizes="100vw"` : ''} alt="${esc(image.alt)}" loading="${loading}" decoding="async" style="--fx:${fx};--fy:${fy}">${clip}</div>`;
    })
    .join('');
}

/**
 * A photograph's video (M27) over it, its poster: muted, inline, and loading nothing until the
 * browser script picks a size and decides motion is welcome (`data-src`), so a visitor who
 * prefers less motion, saves data or has no script downloads only the still.
 */
function videoHtml(
  source: ImageSource,
  video: Video,
  videoUrl: NonNullable<RenderOptions['videoUrl']>,
  fx: string,
  fy: string,
): string {
  const [small, large] = [...video.sizes].sort((a, b) => a - b);
  // WebM first where there is one: smaller, and a browser that can't play it moves on to MP4.
  const sources = [...video.formats]
    .sort((a, b) => (a === 'webm' ? -1 : b === 'webm' ? 1 : 0))
    .flatMap((format) => {
      const url = small === undefined ? null : videoUrl(source, format, small);
      if (!url) return [];
      const big = large === undefined ? null : videoUrl(source, format, large);
      return [
        `<source data-src="${esc(url)}"${big ? ` data-src-large="${esc(big)}"` : ''} type="video/${format}">`,
      ];
    });
  if (sources.length === 0) return '';
  return `<video class="dm-video" muted playsinline disablepictureinpicture disableremoteplayback preload="none" aria-hidden="true" tabindex="-1" data-seconds="${String(video.seconds)}" style="--fx:${fx};--fy:${fy}">${sources.join('')}</video>`;
}

/** Where Unsplash and Pexels ask to be linked from a credit (M29). */
export const PROVIDERS = {
  unsplash: {
    name: 'Unsplash',
    home: 'https://unsplash.com/?utm_source=daymark&utm_medium=referral',
  },
  pexels: { name: 'Pexels', home: 'https://www.pexels.com' },
} as const;

/**
 * Credit for the moment's photographs from Unsplash or Pexels (M29), as both ask: the
 * photographer, linked, and the provider, linked. The providers stay named on the photo; the full
 * credits open from its ⓘ, a <details> so it needs no script. A kiosk shows them open (M36).
 */
function credits(images: readonly PresentedImage[], open: boolean, attrs = ''): string {
  const seen = new Set<string>();
  const providers = new Set<string>();
  const parts = images.flatMap(({ credit }) => {
    if (!credit || seen.has(credit.url)) return [];
    seen.add(credit.url);
    const provider = PROVIDERS[credit.provider];
    providers.add(provider.name);
    return [
      `<li>Photo by <a href="${esc(credit.url)}" target="_blank" rel="noopener noreferrer">${esc(credit.name)}</a> on <a href="${esc(provider.home)}" target="_blank" rel="noopener noreferrer">${provider.name}</a></li>`,
    ];
  });
  if (parts.length === 0) return '';
  const label = `${parts.length > 1 ? 'Photos' : 'Photo'} · ${[...providers].join(', ')}`;
  return `<details class="dm-credit"${attrs}${open ? ' open' : ''}><summary aria-label="${esc(`Photo credits (${label})`)}"><span aria-hidden="true">${esc(label)}</span>${ICON.info}</summary><ul class="dm-credit-list">${parts.join('')}</ul></details>`;
}

/**
 * A moment's credits: its own photographs', or the deck's (M44) when it has none. Over the deck's
 * photographs a moment's own may all fail to load; the deck's credits wait, hidden, to take their
 * place (`browser.ts`).
 */
function momentCredits(
  event: PresentedEvent,
  backdrop: PresentedBackdrop | null | undefined,
  open: boolean,
): string {
  if (!backdrop) return credits(event.images, open);
  if (event.images.length === 0) return credits(backdrop.images, open);
  return `${credits(event.images, open, ' data-credits="own"')}${credits(backdrop.images, open, ' data-credits="deck" hidden')}`;
}

function route(event: PresentedEvent): string {
  if (!event.route) return '';
  const { from, via, to } = event.route;
  return `<div class="dm-route" role="img" aria-label="${esc(`From ${from}${via ? ` via ${via}` : ''} to ${to}`)}">
<span class="dm-city" aria-hidden="true">${esc(from)}</span>
<div class="dm-arc" aria-hidden="true"><svg class="dm-arc-line" viewBox="0 0 220 36" preserveAspectRatio="none"><path d="M6,30 Q110,-18 214,30" fill="none" stroke="currentColor" style="color:var(--dm-accent)" stroke-width="1" stroke-dasharray="3 6" opacity=".75" vector-effect="non-scaling-stroke"/>${via ? '<circle cx="110" cy="6" r="3" fill="currentColor" style="color:var(--dm-accent)"/>' : ''}</svg>${ICON.plane}${via ? `<span class="dm-via">${esc(via)}</span>` : ''}</div>
<span class="dm-city" aria-hidden="true">${esc(to)}</span>
</div>`;
}

/** The countdown in the moment's layout (M11), as the deck and an embed show it. */
export function counterHtml(
  event: PresentedEvent,
  now: number,
  view: CountdownView = countdownView(event.instant, now),
): string {
  const t = event.theme;
  const units = UNITS.map(
    (u, i) =>
      `${i > 0 ? '<span class="dm-sep" aria-hidden="true">·</span>' : ''}<div class="dm-unit"><span class="dm-num" data-cd="${u.key}">${view[u.key]}</span><span class="dm-lbl"><span class="dm-long">${u.long}</span><span class="dm-short">${u.short}</span></span></div>`,
  ).join('');
  const layout = t.countdown;
  const cd = (key: keyof CountdownView, cls: string) =>
    `<span class="${cls}" data-cd="${key}">${esc(view[key])}</span>`;
  const timer = `role="timer" aria-live="off" aria-label="${esc(countdownLabel(event.instant, now, event.headline))}"`;
  return {
    full: `<div class="dm-timer dm-count" ${timer}>${units}</div>`,
    days: `<div class="dm-timer dm-big" ${timer}>${cd('big', 'dm-big-num')}${cd('bigUnit', 'dm-big-unit')}</div>`,
    split: `<div class="dm-timer dm-split" ${timer}><div class="dm-split-days">${cd('d', 'dm-split-num')}${cd('dayWord', 'dm-split-word')}</div><div class="dm-clock"><span class="dm-clock-rule" aria-hidden="true"></span>${cd('clock', '')}<span class="dm-clock-rule" aria-hidden="true"></span></div></div>`,
    words: `<p class="dm-timer dm-words" ${timer}>${cd('words', '')}</p>`,
    quiet: `<div class="dm-timer dm-quiet" ${timer}>${cd('big', 'dm-quiet-num')}${cd('bigShort', 'dm-quiet-unit')}</div>`,
  }[layout];
}

/**
 * A memory (M26): a quiet “40 days ago” in place of the arrival words, the owner's note, then the
 * date and how many photographs from the day there are.
 */
function memoryHtml(event: PresentedEvent, more: boolean): string {
  const { memory } = event;
  if (!memory) return '';
  const photos =
    memory.photos > 0 ? ` · ${String(memory.photos)} photo${memory.photos === 1 ? '' : 's'}` : '';
  return `<div class="dm-memory">
<div class="dm-rule" aria-hidden="true"></div>
<p class="dm-ago">${esc(agoWords(memory.days))}</p>
${memory.note ? `<p class="dm-note">${esc(memory.note)}</p>` : ''}
<p class="dm-since"><span data-date>${esc(formatDate(event.instant, event.timeZone))}</span>${photos}</p>
${more ? `<button type="button" class="dm-next" data-go="next">Next moment ${ICON.down}</button>` : ''}
</div>`;
}

/**
 * What a moment's section carries for its programme (M34): when it shows, and what the browser
 * needs to lay it on a repeating moment's next day.
 */
export function dayData(event: PresentedEvent): string {
  const p = event.programme;
  if (!p) return '';
  // A repeating moment's zone comes with `repeatData`; only it ever needs laying on another day.
  return ` data-day-start="${String(p.start)}" data-day-end="${String(p.end)}" data-day-from="${esc(p.from)}"`;
}

/** The state a moment shows at `now`: its programme on the day, else the countdown's. */
export function momentState(event: PresentedEvent, now: number): string {
  if (event.memory) return 'memory';
  if (event.programme && programmeState(event.programme, now).on) return 'day';
  return countdown(event.instant, now).arrived ? 'arrived' : 'counting';
}

/**
 * The day itself (M34): the programme, the item happening marked “Now”, the next one with a small
 * countdown to it, and past ones faded. The browser moves the marks on as the day goes.
 */
export function dayHtml(event: PresentedEvent, now: number): string {
  const p = event.programme;
  if (!p) return '';
  const state = programmeState(p, now);
  const items = p.items
    .map((item, i) => {
      const role = i === state.current ? 'now' : i === state.next ? 'next' : '';
      const cls = role ? ` is-${role}` : i < state.current ? ' is-past' : '';
      const tag =
        role === 'now' ? 'Now' : role === 'next' ? `Next · ${inShort(item.instant, now)}` : '';
      return `<li class="dm-item${cls}" data-at="${String(item.instant)}" data-time="${esc(item.time)}"${role === 'now' ? ' aria-current="time"' : ''}>
<time class="dm-item-time" datetime="${new Date(item.instant).toISOString()}">${esc(item.time)}</time>
<span class="dm-item-body"><span class="dm-item-title">${esc(item.title)}</span>${item.place ? `<span class="dm-item-place">${esc(item.place)}</span>` : ''}${item.text ? `<span class="dm-item-text">${esc(item.text)}</span>` : ''}</span>
<span class="dm-item-tag" data-tag>${esc(tag)}</span>
</li>`;
    })
    .join('');
  return `<div class="dm-day" data-day>
<p class="dm-day-label">Today · <span data-day-date>${esc(formatDate(p.start, event.timeZone))}</span></p>
<ol class="dm-items" tabindex="0" aria-label="${esc(`What happens today at ${event.headline}`)}">${items}</ol>
</div>`;
}

/** The day of the month a covered moment opens, for the seal on its doors. */
function revealDay(event: PresentedEvent): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: event.timeZone, day: 'numeric' }).format(
    event.instant,
  );
}

/** Two theme-coloured doors meeting at an accent seam: a covered moment's cover, and its veil. */
const doors = (seal = '') =>
  `<div class="dm-door dm-door-l"></div><div class="dm-door dm-door-r"></div>${seal ? `<span class="dm-seal">${seal}</span>` : ''}`;

/**
 * A moment still covered (M25): the doors, when it opens and a countdown to that. The presented
 * event holds nothing of the moment itself, so nothing here can give it away.
 */
export function coveredMoment(
  event: PresentedEvent,
  index: number,
  total: number,
  now: number,
  active: boolean,
): string {
  const t = event.theme;
  const when = revealedOn(event.instant, event.timeZone, now);
  const view = countdownView(event.instant, now);
  const counter = counterHtml({ ...event, headline: 'the reveal' }, now, view);
  return `<section class="dm-moment dm-covered dm-cd-${t.countdown}${active ? ' is-active' : ''}" id="moment-${String(index + 1)}" data-id="${esc(event.id)}" data-index="${String(index)}" data-instant="${String(event.instant)}" data-covered data-label="the reveal" data-state="${countdown(event.instant, now).arrived ? 'arrived' : 'counting'}" aria-roledescription="moment" aria-label="${esc(`${String(index + 1)} of ${String(total)}: ${event.headline}, ${when}`)}" style="${themeStyle(t)}">
<div class="dm-stage dm-cover" aria-hidden="true">${doors(esc(revealDay(event)))}</div>
<div class="dm-content">
<p class="dm-eyebrow">${esc(event.headline)}</p>
<h2 class="dm-headline dm-h-${t.headline}">${esc(when)}</h2>
<div class="dm-counting">
${counter}
<p class="dm-when"><time datetime="${new Date(event.instant).toISOString()}">${esc(formatWhen(event.instant, event.timeZone))}</time></p>
</div>
<div class="dm-arrival">
<div class="dm-rule" aria-hidden="true"></div>
<p class="dm-arrived" role="status">Opening…</p>
</div>
</div>
</section>`;
}

function moment(
  event: PresentedEvent,
  index: number,
  total: number,
  {
    now,
    imageUrl,
    imageSrcset,
    videoUrl,
    eager,
    active,
    kiosk,
    backdrop,
  }: {
    now: number;
    imageUrl: RenderOptions['imageUrl'];
    imageSrcset: RenderOptions['imageSrcset'];
    videoUrl: RenderOptions['videoUrl'];
    eager: boolean;
    active: boolean;
    kiosk: boolean;
    /** The deck's photographs (M44): the moment's own then lie in the backdrop, not here. */
    backdrop: PresentedBackdrop | null;
  },
): string {
  if (event.covered) return coveredMoment(event, index, total, now, active);
  const state = momentState(event, now);
  const view = countdownView(event.instant, now);
  const t = event.theme;
  const style = themeStyle(t);
  // A moment that was covered keeps its doors, closed and hidden, for the browser to open once.
  const revealed = event.revealedAt === null ? '' : ` data-revealed="${esc(event.id)}"`;
  const veil =
    event.revealedAt === null ? '' : `<div class="dm-veil" aria-hidden="true">${doors()}</div>\n`;
  const counter = counterHtml(event, now, view);
  const sparks = [
    [18, 120, 0],
    [34, 80, 1.4],
    [52, 140, 0.6],
    [68, 100, 2.2],
    [82, 60, 3.1],
  ]
    .map(
      ([left, bottom, delay]) =>
        `<span class="dm-spark" style="left:${String(left)}%;bottom:${String(bottom)}px;animation-delay:${String(delay)}s"></span>`,
    )
    .join('');
  return `<section class="dm-moment dm-cd-${t.countdown} ${motionClasses(t)}${active ? ' is-active' : ''}" id="moment-${String(index + 1)}" data-id="${esc(event.id)}" data-index="${String(index)}" data-instant="${String(event.instant)}"${repeatData(event)}${dayData(event)} data-state="${state}"${event.past ? ' data-past' : ''} data-slide-seconds="${String(t.slideSeconds)}"${revealed} aria-roledescription="moment" aria-label="${esc(`${String(index + 1)} of ${String(total)}: ${event.headline}`)}" style="${style}">
${backdrop ? '' : `<div class="dm-stage">${slides(event.images, eager, imageUrl, imageSrcset, videoUrl)}</div>\n<div class="dm-scrim"></div>\n`}${veil}<div class="dm-sparks" aria-hidden="true">${sparks}</div>
<div class="dm-content">
${event.eyebrow ? `<p class="dm-eyebrow">${words(event, 'eyebrow')}</p>` : ''}
<h2 class="dm-headline dm-h-${t.headline}">${words(event, 'headline')}</h2>
<div class="dm-counting">
${counter}
<p class="dm-when"><time datetime="${new Date(event.instant).toISOString()}">${esc(formatWhen(event.instant, event.timeZone))}</time></p>
</div>
<div class="dm-arrival">
<div class="dm-rule" aria-hidden="true"></div>
<p class="dm-arrived">${words(event, 'arrivalText', 'It’s here')}</p>
<p class="dm-since"><span data-since>${esc(arrivedAgo(event.instant, now))}</span> · <span data-date>${esc(formatDate(event.instant, event.timeZone))}</span></p>
${index < total - 1 ? `<button type="button" class="dm-next" data-go="next">Next moment ${ICON.down}</button>` : ''}
</div>
${memoryHtml(event, index < total - 1)}
${dayHtml(event, now)}
${route(event)}
</div>
${momentCredits(event, backdrop, kiosk)}
</section>`;
}

/**
 * The deck's photographs (M44) as one layer behind the track: their slideshow, which the browser
 * keeps running while visitors move between moments, then each moment's own photographs over it
 * (shown while that moment is, cross-fading in and out), then one scrim for them all. A covered
 * moment's own are never here: the presented deck holds none.
 */
function backdropHtml(
  deck: PresentedDeck,
  backdrop: PresentedBackdrop,
  opening: number,
  {
    imageUrl,
    imageSrcset,
    videoUrl,
  }: {
    imageUrl: RenderOptions['imageUrl'];
    imageSrcset: RenderOptions['imageSrcset'];
    videoUrl: RenderOptions['videoUrl'];
  },
): string {
  const own = deck.events
    .map((event, i) => {
      if (event.covered || event.images.length === 0) return '';
      const near = Math.abs(i - opening) <= 1;
      return `<div class="dm-stage dm-own ${motionClasses(event.theme)}${i === opening ? ' is-shown' : ''}" data-own="${String(i)}" data-slide-seconds="${String(event.theme.slideSeconds)}"${event.past ? ' data-past' : ''}>${slides(event.images, near, imageUrl, imageSrcset, videoUrl)}</div>`;
    })
    .join('');
  const past = deck.events[opening]?.past ? ' data-past' : '';
  return `<div class="dm-backdrop" data-backdrop${past}>
<div class="dm-stage dm-deck-photos ${motionClasses(backdrop.theme)}" data-deck-photos data-slide-seconds="${String(backdrop.theme.slideSeconds)}">${slides(backdrop.images, true, imageUrl, imageSrcset, videoUrl)}</div>${own}
<div class="dm-scrim"></div>
</div>`;
}

/**
 * The deck as HTML, ready to be enhanced by `mountDeck`. Without JavaScript it still shows every
 * moment as a scrollable section, its countdown frozen at `now`.
 */
export function renderDeck(deck: PresentedDeck, options: RenderOptions): string {
  const {
    now,
    imageUrl,
    imageSrcset,
    videoUrl,
    embedded = false,
    homeHref = '/',
    calendar = null,
    reminders = null,
    kiosk = null,
    reportHref = null,
    guestBook = null,
    guestPhotos = null,
  } = options;
  const total = deck.events.length;
  // A kiosk (M36) has nothing to press: no buttons, dots, sheets or links of ours.
  const controls = !kiosk;
  const kioskData = kiosk
    ? ` data-kiosk="${String(kiosk.seconds)}" data-kiosk-version="${esc(kiosk.version)}" data-kiosk-poll="${esc(kiosk.poll)}"`
    : '';
  const deckClass = `dm-deck${embedded ? ' dm-embedded' : ''}${kiosk ? ' dm-kiosk' : ''}`;
  const opening = Math.max(0, deck.opening);
  const first = deck.events[opening];
  const chrome = first ? themeStyle(first.theme) : '';
  const head = `<header class="dm-top">
<div class="dm-title"><h1 class="dm-name">${esc(deck.name)}</h1>${total > 0 ? `<span class="dm-pos" data-pos>${pad2(opening + 1)} / ${pad2(total)}</span>` : ''}</div>
${controls ? `<div class="dm-actions">${guestPhotos && total > 0 ? guestPhotoLink(guestPhotos, opening, esc) : ''}${guestBook && total > 0 ? guestBookButton() : ''}${reminders && total > 0 ? remindButton() : ''}${calendar && first ? calendarButton(first.covered ? null : esc(calendar.links(first).ics)) : ''}${total > 1 ? `<button type="button" class="dm-ghost" data-all aria-haspopup="dialog" aria-label="All moments">${ICON.list}<span class="dm-ghost-label" aria-hidden="true">All moments</span></button>` : ''}${reportHref ? `<a class="dm-icon dm-report" href="${esc(reportHref)}" aria-label="Report this deck" title="Report this deck">${ICON.flag}</a>` : ''}</div>` : '<p class="dm-kiosk-status" data-kiosk-status role="status" hidden></p>'}
</header>`;
  if (total === 0) {
    return `<div class="${deckClass}" data-daymark-deck${kioskData}>${head}<div class="dm-stage"><div class="dm-fallback"></div></div><div class="dm-scrim"></div><div class="dm-empty"><p>Nothing to count down to yet.</p></div></div>`;
  }
  const sections = deck.events
    .map((event, i) =>
      moment(event, i, total, {
        now,
        imageUrl,
        imageSrcset,
        videoUrl,
        eager: Math.abs(i - opening) <= 1,
        active: i === opening,
        kiosk: kiosk !== null,
        backdrop: deck.backdrop,
      }),
    )
    .join('\n');
  const dots = deck.events
    .map(
      (event, i) =>
        `<button type="button" class="dm-dotbtn" data-index="${String(i)}" aria-label="${esc(`Go to ${event.headline}${event.memory ? ', a memory' : ''}`)}" aria-current="${String(i === opening)}"><span class="dm-dot${event.memory ? ' dm-dot-memory' : ''}"></span></button>`,
    )
    .join('');
  const rows = deck.events
    .map((event, i) => {
      const past = event.instant <= now;
      const today = event.programme && programmeState(event.programme, now).on;
      const sub = event.covered
        ? `Revealed on ${formatDay(event.instant, event.timeZone)}`
        : `${formatDay(event.instant, event.timeZone)}${event.memory ? ' · a memory' : today ? ' · today' : past ? ' · arrived' : ''}`;
      return `<li><button type="button" class="dm-row" data-index="${String(i)}" aria-current="${String(i === opening)}"><span class="dm-badge">${pad2(i + 1)}</span><span class="dm-row-text"><span class="dm-row-title">${esc(event.headline)}</span><span class="dm-row-sub">${esc(sub)}</span></span></button></li>`;
    })
    .join('');
  // The next midnight in any of the moments' zones: from then on the server would draw the deck
  // differently (a memory, “2 days ago”, a new order), so an open page loads again (M26).
  const freshUntil = Math.min(...deck.events.map((e) => nextDayStart(e.timeZone, now)));
  return `<div class="${deckClass}" data-daymark-deck data-opening="${String(opening)}" data-fresh-until="${String(freshUntil)}"${kioskData} style="${chrome}">
${deck.backdrop ? `${backdropHtml(deck, deck.backdrop, opening, { imageUrl, imageSrcset, videoUrl })}\n` : ''}${head}
<div class="dm-track" data-track tabindex="0" role="group" aria-label="Moments">
${sections}
</div>
${controls && total > 1 ? `<nav class="dm-dots" aria-label="Moments in this deck">${dots}</nav>` : ''}
${controls && total > 1 ? `<div class="dm-arrows"><button type="button" class="dm-icon" data-go="prev" aria-label="Previous moment"${opening <= 0 ? ' aria-disabled="true"' : ''}>${ICON.up}</button><button type="button" class="dm-icon" data-go="next" aria-label="Next moment"${opening >= total - 1 ? ' aria-disabled="true"' : ''}>${ICON.down}</button></div>` : ''}
${controls && videoUrl && [...deck.events.flatMap((e) => e.images), ...(deck.backdrop?.images ?? [])].some((i) => i.video) ? `<button type="button" class="dm-icon dm-pausevideo" data-pause-video aria-pressed="false" aria-label="Pause the background video" hidden>${ICON.pause}</button>` : ''}
${!controls || homeHref === null ? '' : `<a class="dm-made" href="${esc(homeHref)}">Made with Daymark</a>`}
${controls && total > 1 ? `<dialog class="dm-sheet" aria-label="All moments" data-sheet><div class="dm-sheet-body"><div class="dm-sheet-head"><h2>All moments</h2><button type="button" class="dm-icon" data-close aria-label="Close">${ICON.close}</button></div><ul class="dm-rows">${rows}</ul></div></dialog>` : ''}
${controls && calendar ? calendarSheet(deck.events, opening, calendar, esc) : ''}
${controls && reminders ? remindSheet(deck.events, opening, reminders, esc) : ''}
${controls && guestBook && total > 0 ? guestBookSheet(deck.events, opening, guestBook, esc) : ''}
</div>`;
}
