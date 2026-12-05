// The bell on a deck shared by link (M24): a button in the header and the sheet it opens, where
// a visitor asks for reminders by this device's notifications or by mail. Rendered on the
// server; `remind-browser.ts` makes it work. Left out of previews, embeds, demos and decks
// visitors need a password for.
import type { PresentedEvent } from '@daymark/core';
import { REMINDER_LABELS, REMINDER_OFFSETS } from '@daymark/core/reminders';

export type ReminderOptions = {
  /** Where the sheet posts: `/api/public/decks/<ref>/reminders`. */
  action: string;
  /** The key browsers subscribe to push with. */
  publicKey: string;
  /** Whether this Daymark can send mail; without it, only notifications are offered. */
  mail: boolean;
  /** What this browser keeps its subscriptions under: the deck's address. */
  key: string;
};

type Esc = (value: string) => string;

export const BELL =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>';
const TICK =
  '<svg class="dm-rem-tick" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
const CLOSE =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/** The header's button; a gold dot shows once this browser gets reminders for the deck. */
export function remindButton(): string {
  return `<button type="button" class="dm-ghost dm-bell" data-remind aria-haspopup="dialog" aria-label="Remind me">${BELL}<span class="dm-bell-dot" data-remind-dot hidden></span><span class="dm-ghost-label" aria-hidden="true">Remind me</span></button>`;
}

/** Ticked to begin with: a week and a day before. */
const START = new Set(['week', 'day']);

export function remindSheet(
  events: readonly PresentedEvent[],
  opening: number,
  options: ReminderOptions,
  esc: Esc,
): string {
  const chips = REMINDER_OFFSETS.map(
    (o) =>
      `<label class="dm-rem-chip"><input type="checkbox" name="offset" value="${o}"${START.has(o) ? ' checked' : ''}>${TICK}<span>${REMINDER_LABELS[o]}</span></label>`,
  ).join('');
  const first = events[opening] ?? events[0];
  const ids = events
    .map(
      (e, i) => `<li data-remind-for="${String(i)}" data-id="${esc(e.id)}">${esc(e.headline)}</li>`,
    )
    .join('');
  const every =
    events.length > 1
      ? `<label class="dm-rem-radio"><input type="radio" name="for" value="deck"> Every moment in this deck</label>`
      : '';
  const mail = options.mail
    ? `<div class="dm-rem-mail"><label for="dm-rem-email">Or email me</label><div class="dm-rem-row"><input id="dm-rem-email" name="email" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com"><button type="submit" class="dm-rem-send">Send</button></div></div>`
    : '';
  return `<dialog class="dm-sheet dm-rem" aria-label="Remind me" data-remind-sheet data-action="${esc(options.action)}" data-key="${esc(options.key)}" data-public-key="${esc(options.publicKey)}"><div class="dm-sheet-body">
<div class="dm-sheet-head"><h2>Remind me</h2><button type="button" class="dm-icon" data-close aria-label="Close">${CLOSE}</button></div>
<ul hidden>${ids}</ul>
<form class="dm-rem-form" data-remind-form novalidate>
<fieldset><legend class="dm-rem-label">When</legend><div class="dm-rem-chips">${chips}</div>
<p class="dm-rem-note">At 09:00 in the moment’s own time zone.</p></fieldset>
<fieldset><legend class="dm-rem-label">For</legend>
<label class="dm-rem-radio"><input type="radio" name="for" value="moment" checked> <span data-remind-headline>${esc(first?.headline ?? '')}</span></label>
${every}</fieldset>
<div class="dm-rem-how">
<button type="button" class="dm-cal-opt dm-rem-push" data-remind-push><span class="dm-cal-glyph">${BELL}</span><span class="dm-cal-text"><span class="dm-cal-name">Notify this device</span><span class="dm-cal-sub">Your browser asks first</span></span></button>
<p class="dm-rem-note" data-remind-ios hidden>On an iPhone or iPad, add this deck to your Home Screen first and open it from there; then it can notify you.</p>
${mail}
</div>
<p class="dm-rem-status" role="status" data-remind-status></p>
</form>
<div class="dm-rem-on" data-remind-on hidden><p data-remind-on-text>This browser gets reminders for this deck.</p><button type="button" class="dm-rem-send" data-remind-stop>Stop reminders</button></div>
<p class="dm-rem-fine">No account needed. Daymark keeps only where to send them, and forgets it after the last reminder or when you stop. Every reminder has a way to stop.</p>
</div></dialog>`;
}

/** The bell's and sheet's styles; the sheet borrows `.dm-sheet` and the calendar's options. */
export const REMIND_CSS = `
.dm-bell { position: relative; }
.dm-bell-dot { position: absolute; top: 8px; right: 9px; width: 8px; height: 8px; border-radius: 50%; background: var(--dm-gold); box-shadow: 0 0 0 2px rgb(var(--dm-ink)); }
.dm-bell-dot[hidden] { display: none; }
.dm-rem-form { display: flex; flex-direction: column; gap: 22px; }
.dm-rem fieldset { border: 0; margin: 0; padding: 0 8px; min-width: 0; }
.dm-rem-label { padding: 0; margin: 0 0 10px; font-size: 11px; letter-spacing: 0.22em; text-transform: uppercase; color: var(--dm-blush); }
.dm-rem-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.dm-rem-chip { position: relative; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: 999px; border: 1px solid rgb(251 243 239 / 0.28); font-size: 14px; cursor: pointer; box-sizing: border-box; }
.dm-rem-chip input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
.dm-rem-chip .dm-rem-tick { display: none; color: var(--dm-gold); }
.dm-rem-chip:has(input:checked) { background: rgb(216 166 87 / 0.18); border-color: var(--dm-gold); }
.dm-rem-chip:has(input:checked) .dm-rem-tick { display: block; }
.dm-rem-chip:has(input:focus-visible) { outline: 2px solid var(--dm-gold); outline-offset: 2px; }
.dm-rem-radio { display: flex; align-items: center; gap: 12px; min-height: 44px; font-size: 15px; }
.dm-rem-radio input { width: 18px; height: 18px; margin: 0; accent-color: var(--dm-gold); }
.dm-rem-note { margin: 10px 0 0; font-size: 13px; line-height: 1.5; color: rgb(251 243 239 / 0.8); }
.dm-rem-how { display: flex; flex-direction: column; gap: 4px; padding-top: 18px; border-top: 1px solid rgb(251 243 239 / 0.14); }
.dm-rem-how > .dm-rem-note { margin: 0 16px; }
.dm-rem-push { width: 100%; border: 0; background: transparent; text-align: left; font: inherit; color: inherit; cursor: pointer; }
.dm-rem-push[hidden] { display: none; }
.dm-rem-mail { display: flex; flex-direction: column; gap: 10px; padding: 8px 16px 0 72px; }
.dm-rem-mail label { font-size: 16px; }
.dm-rem-row { display: flex; gap: 8px; }
.dm-rem-row input { flex: 1; min-width: 0; height: 44px; border-radius: 999px; border: 1px solid rgb(251 243 239 / 0.32); background: rgb(251 243 239 / 0.06); color: inherit; font: 400 16px var(--dm-sans); padding: 0 18px; box-sizing: border-box; }
.dm-rem-row input:focus-visible { outline: 2px solid var(--dm-gold); outline-offset: 2px; }
.dm-rem-send { height: 44px; padding: 0 20px; border-radius: 999px; border: 0; background: var(--dm-gold); color: rgb(var(--dm-ink)); font: 500 12px var(--dm-sans); letter-spacing: 0.2em; text-transform: uppercase; cursor: pointer; }
.dm-rem-send:focus-visible { outline: 2px solid var(--dm-cream); outline-offset: 2px; }
.dm-rem-send:disabled { opacity: 0.6; cursor: default; }
.dm-rem-status { margin: 0 8px; min-height: 1.4em; font-size: 14px; line-height: 1.5; color: var(--dm-gold-soft); }
.dm-rem-on { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; padding: 0 8px; }
.dm-rem-on[hidden], .dm-rem-form[hidden] { display: none; }
.dm-rem-on p { margin: 0; font-size: 16px; line-height: 1.5; }
.dm-rem-fine { margin: 28px 8px 0; font-size: 12px; line-height: 1.6; color: rgb(251 243 239 / 0.72); }
`;
