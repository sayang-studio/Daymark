// “Add to calendar”: a button in the deck's header and the sheet it opens for the moment in view
// (M17). Its own file and styles, so public pages can have it and previews and embeds leave it out.

import type { PresentedEvent } from '@daymark/core';

import { formatWhen } from './format';

/** Where a moment can be added to a calendar. */
export type CalendarLinks = { ics: string; google: string; outlook: string };

export type CalendarOptions = {
  links: (event: PresentedEvent) => CalendarLinks;
  /** The deck's feed (https), for decks shared by link; null otherwise. */
  feed: string | null;
};

type Esc = (value: string) => string;

const GLYPH = {
  calendar:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg>',
  download:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  out: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5"/></svg>',
  feed: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/></svg>',
};

/**
 * The header's button. `ics`, the opening moment's file, makes it a link that works without
 * JavaScript; browser.ts turns it into the button that opens the sheet.
 */
export function calendarButton(ics: string | null): string {
  const inside = `${GLYPH.calendar}<span class="dm-ghost-label" aria-hidden="true">Add to calendar</span>`;
  return ics === null
    ? `<button type="button" class="dm-ghost" data-cal aria-haspopup="dialog" aria-label="Add to calendar">${inside}</button>`
    : `<a class="dm-ghost" data-cal href="${ics}" aria-label="Add to calendar">${inside}</a>`;
}

const TARGET = {
  download: ' download',
  tab: ' target="_blank" rel="noopener noreferrer"',
  app: '',
};

const option = (href: string, glyph: string, title: string, sub: string, to: keyof typeof TARGET) =>
  `<li><a class="dm-cal-opt" href="${href}"${TARGET[to]}><span class="dm-cal-glyph">${glyph}</span><span class="dm-cal-text"><span class="dm-cal-name">${title}</span><span class="dm-cal-sub">${sub}</span></span></a></li>`;

/** The sheet: one panel per moment (the browser shows the one in view), then the deck's feed. */
export function calendarSheet(
  events: readonly PresentedEvent[],
  opening: number,
  options: CalendarOptions,
  esc: Esc,
): string {
  const panels = events
    .map((event, i) => {
      // A covered moment (M25) has nothing to add yet; a calendar would keep the placeholder.
      if (event.covered) {
        return `<div class="dm-cal-moment" data-cal-for="${String(i)}"${i === opening ? '' : ' hidden'}>
<p class="dm-cal-headline">${esc(event.headline)}</p>
<p class="dm-cal-note">It can go in a calendar once it is revealed.</p>
</div>`;
      }
      const links = options.links(event);
      const every = event.repeat ? ` · every ${event.repeat.every}` : '';
      return `<div class="dm-cal-moment" data-cal-for="${String(i)}"${i === opening ? '' : ' hidden'}>
<p class="dm-cal-headline">${esc(event.headline)}</p>
<p class="dm-cal-sub"><span data-cal-when>${esc(formatWhen(event.instant, event.timeZone))}</span>${every}</p>
<ul class="dm-cal-opts">
${option(esc(links.ics), GLYPH.download, 'Download the event', 'Apple Calendar, Outlook and others', 'download')}
${option(esc(links.google), GLYPH.out, 'Google Calendar', 'Opens in a new tab', 'tab')}
${option(esc(links.outlook), GLYPH.out, 'Outlook.com', event.repeat ? 'Adds the next time only' : 'Opens in a new tab', 'tab')}
</ul>
</div>`;
    })
    .join('\n');
  const feed = options.feed
    ? `<div class="dm-cal-feed"><ul class="dm-cal-opts">${option(esc(options.feed.replace(/^https?:/, 'webcal:')), GLYPH.feed, 'Subscribe to every moment', 'Stays in step with this deck', 'app')}</ul>
<p class="dm-cal-address">Or add this address in your calendar app: <span>${esc(options.feed)}</span></p></div>`
    : '';
  return `<dialog class="dm-sheet" aria-label="Add to calendar" data-cal-sheet><div class="dm-sheet-body"><div class="dm-sheet-head"><h2>Add to calendar</h2><button type="button" class="dm-icon" data-close aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
${panels}
${feed}
</div></dialog>`;
}

/** The sheet's own styles; it borrows `.dm-sheet` from the deck's. */
export const CALENDAR_CSS = `
.dm-actions { display: flex; gap: 8px; flex: none; }
.dm-cal-moment { display: flex; flex-direction: column; gap: 6px; }
.dm-cal-moment[hidden] { display: none; }
.dm-cal-moment > .dm-cal-headline { margin: 0 8px; font-size: 18px; }
.dm-cal-moment > .dm-cal-sub { margin: 0 8px 18px; }
.dm-cal-note { margin: 0 8px 18px; font-size: 15px; line-height: 1.5; color: rgb(251 243 239 / 0.8); }
.dm-cal-sub { font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--dm-blush); }
.dm-cal-opts { display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0; }
.dm-cal-opt { display: flex; align-items: center; gap: 16px; min-height: 44px; padding: 14px 16px; border-radius: 14px; color: inherit; text-decoration: none; }
.dm-cal-opt:hover { background: rgb(251 243 239 / 0.08); }
.dm-cal-glyph { width: 40px; height: 40px; border-radius: 50%; border: 1px solid rgb(216 166 87 / 0.55); color: var(--dm-gold); display: flex; align-items: center; justify-content: center; flex: none; }
.dm-cal-text { display: flex; flex-direction: column; gap: 4px; }
.dm-cal-name { font-size: 16px; }
.dm-cal-feed { margin-top: 18px; padding-top: 18px; border-top: 1px solid rgb(251 243 239 / 0.14); }
.dm-cal-address { margin: 4px 8px 0 72px; font-size: 13px; line-height: 1.5; color: rgb(251 243 239 / 0.8); }
.dm-cal-address span { color: var(--dm-gold-soft); overflow-wrap: anywhere; }
`;
