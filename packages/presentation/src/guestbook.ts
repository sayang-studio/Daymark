// The guest book on a deck page (M32): a button in the header and the sheet it opens, where people
// signed in react to the moment in view and leave a greeting. The sheet is an empty frame here:
// `guestbook-browser.ts` fills it from `/d/<ref>/guestbook.json`, so greetings never enter the
// page's HTML, its offline copy or a link preview. Left out of previews, embeds and kiosks.
import type { PresentedEvent } from '@daymark/core';
import { GREETING_MAX, REACTIONS, REACTION_LABELS, type Reaction } from '@daymark/core/guestbook';

export type GuestBookOptions = {
  /** Where the sheet reads the guest book: `/d/<ref>/guestbook.json`. */
  source: string;
  /** Where it writes: `/api/guestbook/<ref>`. */
  action: string;
};

/**
 * “Add photos” (M33), while the instance and the deck take photos from guests: a link to the
 * management app's upload page for the moment in view.
 */
export type GuestPhotoOptions = {
  /** The upload page without the moment: `/app/guest-photos/<ref>/`. */
  base: string;
  /** Each moment's id where it takes photos, in the deck's order; `''` where it doesn't. */
  ids: readonly string[];
};

type Esc = (value: string) => string;

const svg = (body: string, size = 18) =>
  `<svg width="${String(size)}" height="${String(size)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${body}</svg>`;

export const REACTION_ICONS: Record<Reaction, string> = {
  love: svg('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'),
  celebrate: svg('<path d="M4 20l5-13 8 8z"/><path d="M14 4v2M19 9h2M17 6l1.5-1.5"/>'),
  cantwait: svg('<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 2M10 3h4"/>'),
  cheers: svg(
    '<path d="M7 3h4l-.5 6a2.5 2.5 0 0 1-3 0zM13 3h4l-.5 6a2.5 2.5 0 0 1-3 0zM9 11v8M15 11v8M7 21h4M13 21h4"/>',
  ),
  wonderful: svg('<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.3l6-.7z"/>'),
};

const BOOK = svg(
  '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>',
  16,
);
const CAMERA = svg(
  '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.2"/>',
  16,
);
const CLOSE = svg('<path d="M6 6l12 12M18 6L6 18"/>', 16);

/** The header's button. */
export function guestBookButton(): string {
  return `<button type="button" class="dm-ghost" data-guestbook aria-haspopup="dialog" aria-label="Guest book">${BOOK}<span class="dm-ghost-label" aria-hidden="true">Guest book</span></button>`;
}

/**
 * The header's “Add photos” link (M33). `guestphotos` in the browser points it at the moment in
 * view and hides it on moments that take no photos.
 */
export function guestPhotoLink(options: GuestPhotoOptions, opening: number, esc: Esc): string {
  const id = options.ids[opening] ?? '';
  return `<a class="dm-ghost" data-guest-photos data-base="${esc(options.base)}" data-ids="${esc(options.ids.join(' '))}" href="${esc(options.base + id)}" aria-label="Add photos"${id ? '' : ' hidden'}>${CAMERA}<span class="dm-ghost-label" aria-hidden="true">Add photos</span></a>`;
}

export function guestBookSheet(
  events: readonly PresentedEvent[],
  opening: number,
  options: GuestBookOptions,
  esc: Esc,
): string {
  const first = events[opening] ?? events[0];
  const ids = events
    .map((e, i) => `<li data-gb-for="${String(i)}" data-id="${esc(e.id)}">${esc(e.headline)}</li>`)
    .join('');
  const reactions = REACTIONS.map(
    (r) =>
      `<button type="button" class="dm-gb-react" data-reaction="${r}" aria-pressed="false" aria-label="${esc(REACTION_LABELS[r])}" disabled>${REACTION_ICONS[r]}<span data-count>0</span></button>`,
  ).join('');
  return `<dialog class="dm-sheet dm-gb" aria-label="Guest book" data-guestbook-sheet data-source="${esc(options.source)}" data-action="${esc(options.action)}"><div class="dm-sheet-body">
<div class="dm-sheet-head"><h2>Guest book</h2><button type="button" class="dm-icon" data-close aria-label="Close">${CLOSE}</button></div>
<ul hidden>${ids}</ul>
<p class="dm-gb-moment" data-gb-headline>${esc(first?.headline ?? '')}</p>
<p class="dm-gb-note" data-gb-closed hidden>No guest book for this moment yet.</p>
<div class="dm-gb-book" data-gb-book>
<section aria-label="Reactions"><div class="dm-gb-reacts" data-gb-reacts>${reactions}</div></section>
<section aria-label="Greetings"><h3 class="dm-gb-label">Greetings</h3><ul class="dm-gb-greetings" data-gb-greetings></ul><p class="dm-gb-note" data-gb-empty hidden>No greetings yet.</p></section>
<form class="dm-gb-form" data-gb-form hidden novalidate>
<label class="dm-gb-label" for="dm-gb-text">Leave a greeting</label>
<textarea id="dm-gb-text" name="text" maxlength="${String(GREETING_MAX)}" rows="3" required></textarea>
<div class="dm-gb-row"><span class="dm-gb-count" data-gb-count aria-live="off">0 / ${String(GREETING_MAX)}</span><button type="submit" class="dm-gb-send">Send</button></div>
</form>
<div class="dm-gb-signin" data-gb-signin hidden><p>Sign in to react or leave a greeting.</p><a class="dm-gb-send" data-gb-signin-link href="/app/">Sign in</a></div>
</div>
<p class="dm-gb-status" role="status" data-gb-status></p>
</div></dialog>`;
}

/** The sheet's styles; it borrows `.dm-sheet` and its head. */
export const GUESTBOOK_CSS = `
.dm-ghost[hidden] { display: none; }
.dm-gb-moment { margin: 0 8px 18px; font: 400 22px/1.25 var(--dm-serif); }
.dm-gb-book { display: flex; flex-direction: column; gap: 24px; padding: 0 8px; }
.dm-gb-book[hidden], .dm-gb-form[hidden], .dm-gb-signin[hidden], .dm-gb-note[hidden] { display: none; }
.dm-gb-label { margin: 0 0 10px; font-size: 11px; font-weight: 400; letter-spacing: 0.22em; text-transform: uppercase; color: var(--dm-blush); }
.dm-gb-reacts { display: flex; flex-wrap: wrap; gap: 8px; }
.dm-gb-react { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; border-radius: 999px; border: 1px solid rgb(251 243 239 / 0.28); background: transparent; color: inherit; font: 400 14px var(--dm-sans); cursor: pointer; box-sizing: border-box; }
.dm-gb-react[aria-pressed="true"] { background: rgb(216 166 87 / 0.18); border-color: var(--dm-gold); }
.dm-gb-react[aria-pressed="true"] svg { color: var(--dm-gold); }
.dm-gb-react:disabled { cursor: default; }
.dm-gb-react:focus-visible, .dm-gb-quiet:focus-visible, .dm-gb-form textarea:focus-visible { outline: 2px solid var(--dm-gold); outline-offset: 2px; }
.dm-gb-greetings { list-style: none; margin: 0; padding: 0; }
.dm-gb-greet { display: flex; flex-direction: column; gap: 6px; padding: 14px 0; border-bottom: 1px solid rgb(251 243 239 / 0.12); }
.dm-gb-who { font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--dm-blush); }
.dm-gb-text { margin: 0; font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-line; }
.dm-gb-meta { display: flex; align-items: center; gap: 12px; font-size: 13px; color: rgb(251 243 239 / 0.8); }
.dm-gb-wait { font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--dm-gold-soft); }
.dm-gb-quiet { min-height: 44px; min-width: 44px; justify-content: center; padding: 0 4px; border: 0; background: transparent; color: inherit; font: 400 13px var(--dm-sans); text-decoration: underline; cursor: pointer; display: inline-flex; align-items: center; }
.dm-gb-form { display: flex; flex-direction: column; }
.dm-gb-form textarea { width: 100%; min-height: 96px; border-radius: 16px; border: 1px solid rgb(251 243 239 / 0.32); background: rgb(251 243 239 / 0.06); color: inherit; font: 400 16px var(--dm-sans); padding: 12px 16px; box-sizing: border-box; resize: vertical; }
.dm-gb-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; }
.dm-gb-count { font-size: 13px; color: rgb(251 243 239 / 0.8); }
.dm-gb-send { display: inline-flex; align-items: center; height: 44px; padding: 0 20px; border-radius: 999px; border: 0; background: var(--dm-gold); color: rgb(var(--dm-ink)); font: 500 12px var(--dm-sans); letter-spacing: 0.2em; text-transform: uppercase; text-decoration: none; cursor: pointer; box-sizing: border-box; }
.dm-gb-send:focus-visible { outline: 2px solid var(--dm-cream); outline-offset: 2px; }
.dm-gb-send:disabled { opacity: 0.6; cursor: default; }
.dm-gb-signin { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
.dm-gb-signin p { margin: 0; font-size: 16px; line-height: 1.5; }
.dm-gb-note { margin: 0 8px; font-size: 14px; line-height: 1.5; color: rgb(251 243 239 / 0.8); }
.dm-gb-book .dm-gb-note { margin: 0; }
.dm-gb-status { margin: 16px 8px 0; min-height: 1.4em; font-size: 14px; line-height: 1.5; color: var(--dm-gold-soft); }
`;
