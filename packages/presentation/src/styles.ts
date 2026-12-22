// The presentation's look, from the design canvas (docs/design.md). Tokens live here once; a
// moment's theme (render.ts, `themeStyle`) sets the --dm-* properties below on its section, and
// the deck's header and controls follow the moment on screen.

import { SCRIM_BANDS } from '@daymark/core/themes';

/** The presentation tokens, for pages around a deck (the not-found page, the password gate). */
export const TOKENS = {
  ink: '#2e1f24',
  cream: '#fbf3ef',
  blush: '#f6d9d8',
  gold: '#d8a657',
  goldSoft: '#f0c896',
  rose: '#c97b92',
  plum: '#7a4a5c',
} as const;

/** The same tokens as custom properties on `:root`, for those pages' own styles. */
export const TOKENS_CSS = `:root{--dm-ink:46 31 36;--dm-cream:${TOKENS.cream};--dm-blush:${TOKENS.blush};--dm-gold:${TOKENS.gold};--dm-gold-soft:${TOKENS.goldSoft};--dm-rose:${TOKENS.rose};--dm-plum:${TOKENS.plum};--dm-serif:'Cormorant Garamond',Georgia,serif;--dm-sans:'Jost',system-ui,sans-serif}`;

export const DECK_CSS = `
.dm-deck {
  --dm-ink: 46 31 36;
  --dm-cream: ${TOKENS.cream};
  --dm-blush: ${TOKENS.blush};
  --dm-gold: ${TOKENS.gold};
  --dm-gold-soft: ${TOKENS.goldSoft};
  --dm-rose: ${TOKENS.rose};
  --dm-plum: ${TOKENS.plum};
  --dm-accent: var(--dm-gold);
  --dm-accent-soft: var(--dm-gold-soft);
  --dm-text: var(--dm-cream);
  --dm-label: var(--dm-blush);
  --dm-scrim: 0.86;
  --dm-display: 'Cormorant Garamond', 'Cormorant', Georgia, 'Times New Roman', serif;
  --dm-body: 'Jost', 'Futura', system-ui, -apple-system, 'Segoe UI', sans-serif;
  --dm-digits: var(--dm-display);
  --dm-digits-weight: 500;
  /* The arrival words and the sheet's title: italic where the display face has one. */
  --dm-flourish: italic;
  --dm-glow1: var(--dm-plum);
  --dm-glow2: var(--dm-rose);
  --dm-glow3: var(--dm-gold-soft);
  position: relative;
  height: 100vh;
  height: 100dvh;
  width: 100%;
  overflow: hidden;
  background: rgb(var(--dm-ink));
  color: var(--dm-text);
  font-family: var(--dm-body);
  -webkit-font-smoothing: antialiased;
  /* Cormorant's default figures are old-style and dip below the line: use capital-height ones. */
  font-variant-numeric: lining-nums;
  /* Sizes follow the deck, not the window, so a preview in a phone frame gets the phone layout. */
  container: dm-deck / size;
}
.dm-deck.dm-embedded { height: 100%; }
.dm-deck *, .dm-deck *::before, .dm-deck *::after { box-sizing: border-box; }
.dm-deck button { font: inherit; color: inherit; }
.dm-deck :focus-visible { outline: 2px solid var(--dm-accent); outline-offset: 3px; }
.dm-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.dm-track {
  height: 100%;
  overflow-y: auto;
  scroll-snap-type: y mandatory;
  overscroll-behavior: contain;
  scrollbar-width: none;
}
.dm-track::-webkit-scrollbar { display: none; }
/* Focusable so the keyboard can scroll it; the ring sits inside, as the track fills the screen. */
.dm-track:focus-visible { outline-offset: -4px; }
.dm-moment {
  position: relative;
  height: 100%;
  overflow: hidden;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  color: var(--dm-text);
}

.dm-stage { position: absolute; inset: 0; overflow: hidden; }
.dm-slide { position: absolute; inset: 0; opacity: 0; transition: opacity var(--dm-fade, 1.8s) ease; }
.dm-slide.is-active { opacity: 1; z-index: 1; }
.dm-tr-slow { --dm-fade: 3s; }
.dm-tr-quick { --dm-fade: 0.8s; }
.dm-tr-bloom .dm-slide { transform: scale(1.06); transition: opacity 1.8s ease, transform 2.6s ease; }
.dm-tr-bloom .dm-slide.is-active { transform: none; }
.dm-slide img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  object-position: var(--fx, 50%) var(--fy, 50%);
  transform-origin: var(--fx, 50%) var(--fy, 50%);
}
.dm-kb .dm-slide.is-active img { animation: dm-kenburns 16s ease-in-out infinite alternate; }
/* A video (M27) lies over its poster, unseen until it plays, and fades back when it ends. */
.dm-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--fx, 50%) var(--fy, 50%);
  opacity: 0;
  transition: opacity 0.8s ease;
  pointer-events: none;
}
.dm-slide.is-playing .dm-video { opacity: 1; }
.dm-pausevideo { position: absolute; left: clamp(24px, 3.9cqw, 56px); bottom: 96px; z-index: 10; color: var(--dm-text); }
.dm-pausevideo[aria-pressed='true'] { color: var(--dm-accent); border-color: var(--dm-accent); }
.dm-pausevideo[hidden] { display: none; }
@keyframes dm-kenburns {
  0% { transform: scale(1) translate(0, 0); }
  100% { transform: scale(1.12) translate(-1.5%, -1.5%); }
}
.dm-kb-subtle .dm-slide.is-active img { animation-name: dm-kenburns-subtle; }
.dm-kb-strong .dm-slide.is-active img { animation-name: dm-kenburns-strong; }
@keyframes dm-kenburns-subtle {
  0% { transform: scale(1) translate(0, 0); }
  100% { transform: scale(1.06) translate(-0.8%, -0.8%); }
}
@keyframes dm-kenburns-strong {
  0% { transform: scale(1) translate(0, 0); }
  100% { transform: scale(1.2) translate(-2.5%, -2.5%); }
}
.dm-fallback {
  position: absolute;
  inset: -4%;
  background:
    radial-gradient(120% 70% at 70% 30%, rgb(var(--dm-ink) / 0) 0%, rgb(var(--dm-ink) / 0.55) 100%),
    linear-gradient(160deg, var(--dm-glow1) 0%, var(--dm-glow2) 48%, var(--dm-glow3) 72%, rgb(var(--dm-ink)) 100%);
}
/* The deck's photographs (M44): one layer behind the track that stays put while the moments
   move over it. A moment's own photographs lie in it too, shown while that moment is. */
.dm-backdrop { position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }
.dm-own { opacity: 0; z-index: 1; transition: opacity var(--dm-fade, 1.8s) ease; }
.dm-own.is-shown { opacity: 1; }
.dm-own[data-past],
.dm-backdrop[data-past] .dm-deck-photos { filter: saturate(0.6) brightness(0.8); }
.dm-scrim {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  /* The oval keeps a busy photo (city lights) from shining through the words; the edges stay bright. */
  background:
    radial-gradient(78% 52% at 50% 62%, rgb(var(--dm-ink) / 0.5) 0%, rgb(var(--dm-ink) / 0.3) 55%, rgb(var(--dm-ink) / 0) 100%),
    linear-gradient(
    180deg,
    rgb(var(--dm-ink) / 0.45) 0%,
    rgb(var(--dm-ink) / 0.05) 26%,
    rgb(var(--dm-ink) / ${String(SCRIM_BANDS.large.alpha)}) ${String(Math.round(SCRIM_BANDS.large.from * 100))}%,
    rgb(var(--dm-ink) / ${String(SCRIM_BANDS.small.alpha)}) ${String(Math.round(SCRIM_BANDS.small.from * 100))}%,
    rgb(var(--dm-ink) / var(--dm-scrim)) 100%
  );
}

.dm-content {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  text-align: center;
  padding: 0 clamp(28px, 8cqw, 120px) calc(env(safe-area-inset-bottom, 0px) + clamp(56px, 10.6cqh, 96px));
}
.dm-eyebrow {
  margin: 0 0 clamp(14px, 2cqh, 18px);
  font-size: clamp(12px, 1cqw, 14px);
  letter-spacing: 0.26em;
  text-transform: uppercase;
  color: var(--dm-label);
  text-shadow: 0 1px 12px rgb(var(--dm-ink) / 0.7);
}
.dm-headline {
  margin: 0 0 clamp(26px, 4.4cqh, 40px);
  max-width: 22ch;
  font-family: var(--dm-display);
  font-weight: 500;
  font-size: clamp(30px, 4.45cqw, 64px);
  line-height: 1.1;
  text-wrap: balance;
  text-shadow: 0 2px 24px rgba(0, 0, 0, 0.35);
}
.dm-h-serif-italic { font-style: italic; }
.dm-h-sans { font-family: var(--dm-body); font-weight: 300; letter-spacing: 0.01em; }

.dm-count {
  display: flex;
  gap: clamp(8px, 1.95cqw, 28px);
  align-items: flex-start;
  margin-bottom: clamp(20px, 3.3cqh, 30px);
}
.dm-unit {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(6px, 1.1cqh, 10px);
  min-width: clamp(56px, 8.3cqw, 120px);
}
.dm-num {
  font-family: var(--dm-digits);
  font-weight: var(--dm-digits-weight);
  font-size: clamp(48px, 7.2cqw, 104px);
  line-height: 0.92;
  font-variant-numeric: lining-nums tabular-nums;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.4);
}
.dm-lbl {
  font-size: clamp(9px, 0.76cqw, 11px);
  letter-spacing: 0.28em;
  text-transform: uppercase;
  color: var(--dm-label);
}
.dm-short { display: none; }
.dm-sep {
  font-family: var(--dm-display);
  font-size: clamp(36px, 4.45cqw, 64px);
  line-height: 1.1;
  color: var(--dm-accent);
  opacity: 0.65;
}
.dm-when {
  margin: 0;
  font-size: clamp(13px, 1cqw, 14px);
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--dm-text) 94%, transparent);
  text-shadow: 0 1px 12px rgb(var(--dm-ink) / 0.7);
}

/* The other countdown layouts; the full clock above is the default. */
.dm-big, .dm-split { display: flex; flex-direction: column; align-items: center; margin-bottom: clamp(20px, 3.3cqh, 30px); }
.dm-big-num, .dm-split-num, .dm-quiet-num {
  font-family: var(--dm-digits);
  font-weight: var(--dm-digits-weight);
  line-height: 0.9;
  font-variant-numeric: lining-nums tabular-nums;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.4);
}
.dm-big-num { font-size: clamp(96px, 13cqw, 184px); }
.dm-big-unit, .dm-quiet-unit {
  margin-top: clamp(8px, 1.4cqh, 14px);
  font-size: clamp(10px, 0.85cqw, 12px);
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--dm-label);
}
.dm-split-days { display: flex; align-items: baseline; gap: clamp(8px, 1cqw, 16px); }
.dm-split-num { font-size: clamp(68px, 9.5cqw, 136px); }
.dm-split-word { font-family: var(--dm-display); font-style: var(--dm-flourish); font-weight: 500; font-size: clamp(28px, 3.2cqw, 46px); }
.dm-clock {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: clamp(10px, 1.6cqh, 16px);
  font-size: clamp(14px, 1.2cqw, 18px);
  letter-spacing: 0.2em;
  color: var(--dm-label);
  font-variant-numeric: lining-nums tabular-nums;
}
.dm-clock-rule { width: 28px; height: 1px; background: var(--dm-accent); }
.dm-words {
  margin: 0 0 clamp(18px, 3cqh, 28px);
  font-family: var(--dm-digits);
  font-weight: var(--dm-digits-weight);
  font-size: clamp(40px, 5.6cqw, 80px);
  line-height: 1.02;
  text-wrap: balance;
  text-shadow: 0 2px 24px rgba(0, 0, 0, 0.35);
}
.dm-quiet { display: flex; align-items: baseline; gap: 10px; }
.dm-quiet-num { font-size: clamp(40px, 4.2cqw, 60px); }
.dm-quiet-unit { margin: 0; }
/* Quiet corner: the words keep to the bottom, the countdown to their right, the photo leads. */
.dm-cd-quiet .dm-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: 'route route' 'eyebrow count' 'headline count' 'arrival arrival';
  align-content: end;
  align-items: end;
  justify-items: start;
  column-gap: clamp(20px, 3cqw, 48px);
  text-align: left;
  /* Clear of the arrows and “Made with Daymark” along the bottom edge. */
  padding: 0 clamp(24px, 5cqw, 72px) calc(env(safe-area-inset-bottom, 0px) + clamp(100px, 14cqh, 128px));
}
.dm-cd-quiet .dm-route { grid-area: route; margin: 0 0 clamp(10px, 1.6cqh, 16px); }
.dm-cd-quiet .dm-arc { width: 132px; }
.dm-cd-quiet .dm-plane { width: 13px; height: 13px; offset-path: path('M4,22 Q66,-14 128,22'); }
.dm-cd-quiet .dm-eyebrow { grid-area: eyebrow; margin-bottom: 8px; }
.dm-cd-quiet .dm-headline { grid-area: headline; margin: 0; max-width: 26ch; font-size: clamp(26px, 2.8cqw, 40px); }
.dm-cd-quiet .dm-counting { grid-area: count; justify-self: end; }
.dm-cd-quiet .dm-when { display: none; }
.dm-cd-quiet .dm-arrival { grid-area: arrival; align-items: flex-start; margin-top: 18px; }
.dm-cd-quiet .dm-memory { grid-area: arrival; align-items: flex-start; margin-top: 18px; text-align: left; }

.dm-arrival { display: none; flex-direction: column; align-items: center; }
.dm-moment[data-state='arrived'] .dm-arrival { display: flex; }
.dm-moment[data-state='arrived'] .dm-counting { display: none; }
.dm-counting { display: flex; flex-direction: column; align-items: center; }
/* A memory (M26): quieter than the arrival, in the text colour rather than the soft accent. */
.dm-memory { display: none; flex-direction: column; align-items: center; }
.dm-moment[data-state='memory'] .dm-memory { display: flex; }
.dm-moment[data-state='memory'] .dm-counting { display: none; }
.dm-memory .dm-rule { width: 32px; margin-bottom: 22px; opacity: 0.8; }
.dm-ago {
  margin: 0 0 18px;
  font-family: var(--dm-display);
  font-style: var(--dm-flourish);
  font-weight: 400;
  font-size: clamp(28px, 2.6cqw, 40px);
  line-height: 1.1;
  color: var(--dm-text);
}
.dm-note {
  margin: 0 0 18px;
  max-width: 34ch;
  font-size: clamp(15px, 1.15cqw, 18px);
  font-weight: 300;
  line-height: 1.55;
  color: color-mix(in srgb, var(--dm-text) 90%, transparent);
  white-space: pre-line;
}
.dm-rule { width: 48px; height: 1px; background: var(--dm-accent); margin-bottom: 26px; }
.dm-arrived {
  margin: 0 0 16px;
  font-family: var(--dm-display);
  font-style: var(--dm-flourish);
  font-weight: 500;
  font-size: clamp(48px, 5cqw, 72px);
  line-height: 1;
  color: var(--dm-accent-soft);
}
.dm-since {
  margin: 0;
  font-size: clamp(12px, 1cqw, 14px);
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--dm-text) 94%, transparent);
  text-shadow: 0 1px 12px rgb(var(--dm-ink) / 0.7);
}
.dm-next {
  margin-top: 24px;
  display: none;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  font-size: 11px;
  letter-spacing: 0.28em;
  text-transform: uppercase;
  cursor: pointer;
}
.dm-sparks { position: absolute; inset: 0; z-index: 3; pointer-events: none; display: none; }
.dm-moment[data-state='arrived'] .dm-sparks { display: block; }

/* The day itself (M34): the programme in the countdown's place; now marked, past items faded. */
.dm-day { display: none; flex-direction: column; align-items: stretch; width: min(560px, 100%); text-align: left; }
.dm-moment[data-state='day'] .dm-day { display: flex; }
.dm-moment[data-state='day'] .dm-counting { display: none; }
.dm-day-label {
  margin: 0 0 clamp(10px, 1.6cqh, 16px);
  text-align: center;
  font-size: clamp(11px, 0.85cqw, 12px);
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: var(--dm-label);
}
.dm-items {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: min(46cqh, 420px);
  overflow-y: auto;
  border-top: 1px solid color-mix(in srgb, var(--dm-accent) 45%, transparent);
}
.dm-item {
  display: grid;
  /* The time column fits its numerals at any size: tabular figures make every row as wide. */
  grid-template-columns: max-content minmax(0, 1fr) auto;
  align-items: baseline;
  column-gap: clamp(12px, 1.4cqw, 20px);
  padding: clamp(10px, 1.5cqh, 14px) 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--dm-text) 14%, transparent);
  transition: color 0.6s ease, background-color 0.6s ease;
}
.dm-item-time {
  white-space: nowrap;
  font-family: var(--dm-digits);
  font-weight: var(--dm-digits-weight);
  font-size: clamp(20px, 1.8cqw, 26px);
  line-height: 1;
  font-variant-numeric: lining-nums tabular-nums;
}
.dm-item-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.dm-item-title { font-size: clamp(15px, 1.2cqw, 18px); line-height: 1.3; }
.dm-item-place, .dm-item-text { font-size: clamp(12px, 0.95cqw, 14px); font-weight: 300; line-height: 1.45; color: color-mix(in srgb, var(--dm-text) 82%, transparent); }
.dm-item-place { letter-spacing: 0.08em; }
.dm-item-tag {
  font-size: clamp(10px, 0.8cqw, 11px);
  letter-spacing: 0.24em;
  text-transform: uppercase;
  white-space: nowrap;
  color: var(--dm-label);
}
/* Faded by colour, not opacity, so a past item still reads at 4.5:1 over the scrim. */
.dm-item.is-past, .dm-item.is-past .dm-item-place, .dm-item.is-past .dm-item-text { color: color-mix(in srgb, var(--dm-text) 66%, transparent); }
.dm-item.is-now { background: color-mix(in srgb, var(--dm-accent) 16%, transparent); }
.dm-item.is-now .dm-item-time, .dm-item.is-now .dm-item-tag { color: var(--dm-accent-soft); }
.dm-item.is-now .dm-item-tag::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 8px;
  border-radius: 50%;
  background: var(--dm-accent);
  vertical-align: middle;
}
.dm-cd-quiet .dm-day { grid-area: arrival; margin-top: 18px; }
.dm-spark {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--dm-accent-soft);
  opacity: 0;
  animation: dm-rise 6s ease-in infinite;
}
@keyframes dm-rise {
  0% { transform: translateY(0); opacity: 0; }
  15% { opacity: 0.9; }
  100% { transform: translateY(-420px); opacity: 0; }
}

.dm-route { display: flex; align-items: center; gap: clamp(10px, 1.1cqw, 16px); margin-top: clamp(20px, 3cqh, 28px); }
.dm-city { font-size: clamp(12px, 1cqw, 14px); letter-spacing: 0.2em; text-shadow: 0 1px 12px rgb(var(--dm-ink) / 0.8); }
.dm-arc { position: relative; width: clamp(132px, 15.3cqw, 220px); aspect-ratio: 220 / 36; }
.dm-arc svg.dm-arc-line { width: 100%; height: 100%; overflow: visible; display: block; }
.dm-via {
  position: absolute;
  top: -22px;
  left: 0;
  right: 0;
  font-size: 12px;
  letter-spacing: 0.2em;
  color: var(--dm-accent-soft);
  text-shadow: 0 1px 12px rgb(var(--dm-ink) / 0.8);
}
.dm-plane {
  position: absolute;
  top: 0;
  left: 0;
  width: 16px;
  height: 16px;
  fill: var(--dm-text);
  offset-path: path('M6,30 Q110,-18 214,30');
  offset-rotate: auto;
  offset-distance: 50%;
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.4));
}
.dm-moment.is-active .dm-plane { animation: dm-fly 5s ease-in-out infinite; }
@keyframes dm-fly {
  0% { offset-distance: 0%; opacity: 0; }
  8% { opacity: 1; }
  92% { opacity: 1; }
  100% { offset-distance: 100%; opacity: 0; }
}

.dm-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: calc(env(safe-area-inset-top, 0px) + clamp(20px, 4cqh, 36px)) clamp(24px, 3.9cqw, 56px) 0;
  pointer-events: none;
}
.dm-top > * { pointer-events: auto; }
.dm-title { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dm-name {
  margin: 0;
  font-size: clamp(10px, 0.76cqw, 11px);
  font-weight: 400;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--dm-label);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dm-pos { font-size: clamp(12px, 0.9cqw, 13px); color: color-mix(in srgb, var(--dm-text) 78%, transparent); font-variant-numeric: lining-nums tabular-nums; }
.dm-ghost {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 20px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--dm-text) 28%, transparent);
  color: var(--dm-text);
  text-decoration: none;
  background: color-mix(in srgb, var(--dm-text) 8%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-size: 12px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  cursor: pointer;
  flex: none;
}
/* Reporting (M38) is there when needed, not a call to action. */
.dm-report { opacity: 0.6; color: var(--dm-text); text-decoration: none; }
.dm-report:hover, .dm-report:focus-visible { opacity: 1; }
.dm-ghost:hover, .dm-icon:hover { background: color-mix(in srgb, var(--dm-text) 16%, transparent); }
.dm-icon[aria-disabled='true'] { opacity: 0.35; cursor: default; background: transparent; }
.dm-icon {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--dm-text) 28%, transparent);
  background: color-mix(in srgb, var(--dm-text) 6%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.dm-icon svg, .dm-ghost svg, .dm-next svg { flex: none; }

.dm-dots {
  position: absolute;
  right: clamp(4px, 1.5cqw, 22px);
  top: 50%;
  transform: translateY(-50%);
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 80%;
  overflow-y: auto;
  scrollbar-width: none;
}
.dm-dotbtn {
  width: 44px;
  height: 28px;
  border: 0;
  padding: 0;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex: none;
}
.dm-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--dm-text) 40%, transparent);
  transition: transform 0.35s ease, background-color 0.35s ease;
}
.dm-dotbtn[aria-current='true'] .dm-dot { background: var(--dm-accent); transform: scale(1.6); }
.dm-dot-memory { background: transparent; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dm-text) 60%, transparent); }

.dm-arrows { position: absolute; left: clamp(24px, 3.9cqw, 56px); bottom: 40px; z-index: 10; display: flex; gap: 10px; }
.dm-made {
  position: absolute;
  right: clamp(24px, 3.9cqw, 56px);
  bottom: 52px;
  z-index: 10;
  font-size: 11px;
  letter-spacing: 0.28em;
  text-transform: uppercase;
  text-decoration: none;
  color: var(--dm-label);
  opacity: 0.75;
}
.dm-made:hover { opacity: 1; color: var(--dm-text); }

.dm-sheet {
  margin: 0 0 0 auto;
  width: min(440px, 100%);
  max-width: 100%;
  height: 100%;
  max-height: 100%;
  border: 0;
  padding: 0;
  /* A shade darker than the ink, nearly opaque. */
  background: color-mix(in srgb, color-mix(in srgb, rgb(var(--dm-ink)) 78%, black) 94%, transparent);
  color: var(--dm-text);
  font-family: var(--dm-body);
}
/* Below the status bar and the notch in a deck opened from the Home Screen. */
.dm-sheet-body { min-height: 100%; padding: calc(env(safe-area-inset-top, 0px) + 36px) 28px calc(env(safe-area-inset-bottom, 0px) + 36px); }
.dm-sheet::backdrop { background: rgb(20 12 16 / 0.55); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.dm-sheet-head { display: flex; justify-content: space-between; align-items: center; padding: 0 8px; margin-bottom: 24px; }
.dm-sheet h2 { margin: 0; font-family: var(--dm-display); font-style: var(--dm-flourish); font-weight: 500; font-size: 32px; }
.dm-rows { display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0; }
.dm-row {
  display: flex;
  align-items: center;
  gap: 20px;
  width: 100%;
  min-height: 44px;
  padding: 16px 20px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.dm-row:hover { background: color-mix(in srgb, var(--dm-text) 8%, transparent); }
.dm-credit {
  position: absolute;
  right: clamp(16px, 3.4cqw, 48px);
  bottom: calc(env(safe-area-inset-bottom, 0px) + 4px);
  z-index: 4;
  font-size: 12px;
  text-align: right;
  color: color-mix(in srgb, var(--dm-text) 85%, transparent);
  text-shadow: 0 1px 10px rgb(var(--dm-ink) / 0.8);
}
.dm-credit summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 4px;
  list-style: none;
  cursor: pointer;
  border-radius: 999px;
}
.dm-credit summary::-webkit-details-marker { display: none; }
.dm-credit summary:focus-visible { outline: 2px solid var(--dm-accent); outline-offset: 2px; }
.dm-credit[open] summary { color: var(--dm-text); }
.dm-credit-list {
  position: absolute;
  right: 0;
  bottom: 100%;
  width: max-content;
  max-width: min(420px, calc(100cqw - 32px));
  margin: 0;
  padding: 6px 16px;
  list-style: none;
  border-radius: 14px;
  background: rgb(var(--dm-ink) / 0.88);
  text-shadow: none;
}
.dm-credit-list li { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0 0.3em; min-height: 44px; }
.dm-credit a { color: inherit; text-underline-offset: 2px; }
/* Past moments (M26): the photograph steps back, so the words read and it looks like a memory. */
.dm-moment[data-past] .dm-stage { filter: saturate(0.6) brightness(0.8); }
.dm-row[aria-current='true'] { background: color-mix(in srgb, var(--dm-accent) 14%, transparent); }
.dm-badge { width: 52px; font-family: var(--dm-display); font-size: 30px; line-height: 1; color: var(--dm-accent); font-variant-numeric: lining-nums tabular-nums; flex: none; }
.dm-row-text { display: flex; flex-direction: column; gap: 4px; }
.dm-row-title { font-size: 16px; }
.dm-row-sub { font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: color-mix(in srgb, var(--dm-label) 88%, rgb(var(--dm-ink))); }

.dm-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 32px; gap: 12px; }
.dm-empty p { margin: 0; color: color-mix(in srgb, var(--dm-text) 80%, transparent); }

@container dm-deck (max-width: 640px) {
  .dm-long { display: none; }
  .dm-short { display: inline; }
  .dm-arrows, .dm-made { display: none; }
  .dm-pausevideo { left: 16px; bottom: calc(env(safe-area-inset-bottom, 0px) + 20px); }
  .dm-moment[data-state='arrived']:not(:last-child) .dm-next,
  .dm-moment[data-state='memory']:not(:last-child) .dm-next { display: flex; }
  .dm-ghost { padding: 0 14px; }
  .dm-ghost .dm-ghost-label { display: none; }
  .dm-dot { width: 6px; height: 6px; }
  .dm-plane { width: 13px; height: 13px; offset-path: path('M4,22 Q66,-14 128,22'); }
  .dm-cd-quiet .dm-content { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'route' 'eyebrow' 'headline' 'count' 'arrival'; }
  .dm-cd-quiet .dm-counting { justify-self: start; margin-top: 10px; }
  .dm-cd-quiet .dm-content { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 56px); }
  .dm-sheet-body { padding: calc(env(safe-area-inset-top, 0px) + 28px) 16px calc(env(safe-area-inset-bottom, 0px) + 28px); }
  /* Room for the full clock below 390 px (a small phone, the editor's phone frame), in wider
     faces too; from 390 px up these give the sizes above, so the look there is unchanged. */
  .dm-count { gap: clamp(4px, 2.06cqw, 8px); }
  .dm-unit { min-width: clamp(44px, 14.36cqw, 56px); }
  .dm-num { font-size: clamp(34px, 12.31cqw, 48px); }
  .dm-item { grid-template-columns: max-content minmax(0, 1fr); }
  .dm-item-tag { grid-column: 2; margin-top: 4px; }
  .dm-item-tag:empty { display: none; }
}

/* Reveals (M25): a covered moment's doors in its theme, and the veil that opens them once. */
.dm-cover { background: rgb(var(--dm-ink)); }
.dm-door {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 50%;
  background:
    repeating-linear-gradient(135deg, color-mix(in srgb, var(--dm-accent) 9%, transparent) 0 1px, transparent 1px 14px),
    linear-gradient(180deg, color-mix(in srgb, rgb(var(--dm-ink)) 88%, var(--dm-text)) 0%, rgb(var(--dm-ink)) 62%);
}
.dm-door-l { left: 0; }
.dm-door-r { right: 0; }
/* The seam where the doors meet, fading out before the words so it never runs behind them. */
.dm-door::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--dm-accent) 60%, transparent) 0%, color-mix(in srgb, var(--dm-accent) 60%, transparent) 40%, transparent 58%);
}
.dm-door-l::after { right: 0; }
.dm-door-r::after { left: 0; }
.dm-seal {
  position: absolute;
  left: 50%;
  top: 38%;
  width: 72px;
  height: 72px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 1px solid var(--dm-accent);
  background: rgb(var(--dm-ink));
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--dm-display);
  font-weight: 500;
  font-size: 34px;
  color: var(--dm-accent-soft);
}
.dm-veil { position: absolute; inset: 0; z-index: 2; pointer-events: none; display: none; }
.dm-unveil .dm-veil { display: block; }
.dm-unveil .dm-door-l { animation: dm-open-l 1.2s cubic-bezier(0.6, 0, 0.3, 1) 0.15s forwards; }
.dm-unveil .dm-door-r { animation: dm-open-r 1.2s cubic-bezier(0.6, 0, 0.3, 1) 0.15s forwards; }
.dm-unveil .dm-content { animation: dm-unveil-rise 1s ease 0.6s both; }
@keyframes dm-open-l { to { transform: translateX(-101%); } }
@keyframes dm-open-r { to { transform: translateX(101%); } }
@keyframes dm-unveil-rise {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: none; }
}

/* TV and kiosk mode (M36): read from across a room, inside a 5% margin a TV may crop (overscan),
   with nothing to press; the words drift a few pixels (the script moves --dm-drift-*) so nothing
   burns in. Sizes follow the screen without the caps made for a desk. */
.dm-kiosk { cursor: none; }
.dm-kiosk .dm-top { padding: 5cqh 5cqw 0; }
.dm-kiosk .dm-content, .dm-kiosk .dm-cd-quiet .dm-content { padding: 5cqh 5cqw 7cqh; }
.dm-kiosk .dm-top, .dm-kiosk .dm-content {
  translate: var(--dm-drift-x, 0) var(--dm-drift-y, 0);
  transition: translate 40s linear;
}
.dm-kiosk .dm-name { font-size: clamp(12px, 1.15cqw, 40px); }
.dm-kiosk .dm-pos { font-size: clamp(13px, 1.15cqw, 40px); }
.dm-kiosk .dm-eyebrow { font-size: clamp(13px, 1.2cqw, 42px); }
.dm-kiosk .dm-headline { font-size: clamp(34px, 5.6cqw, 200px); max-width: 24ch; }
.dm-kiosk .dm-unit { min-width: clamp(64px, 10cqw, 340px); }
.dm-kiosk .dm-num { font-size: clamp(54px, 8.6cqw, 300px); }
.dm-kiosk .dm-sep { font-size: clamp(40px, 5.4cqw, 190px); }
.dm-kiosk .dm-lbl { font-size: clamp(11px, 1cqw, 34px); }
.dm-kiosk .dm-when, .dm-kiosk .dm-since, .dm-kiosk .dm-city { font-size: clamp(14px, 1.2cqw, 42px); }
.dm-kiosk .dm-big-num { font-size: clamp(110px, 15cqw, 520px); }
.dm-kiosk .dm-big-unit, .dm-kiosk .dm-quiet-unit { font-size: clamp(12px, 1.1cqw, 38px); }
.dm-kiosk .dm-split-num { font-size: clamp(76px, 11cqw, 380px); }
.dm-kiosk .dm-split-word { font-size: clamp(32px, 3.8cqw, 130px); }
.dm-kiosk .dm-clock { font-size: clamp(16px, 1.5cqw, 52px); }
.dm-kiosk .dm-words { font-size: clamp(44px, 6.4cqw, 220px); }
.dm-kiosk .dm-quiet-num { font-size: clamp(48px, 5.2cqw, 180px); }
.dm-kiosk .dm-arrived { font-size: clamp(54px, 6.2cqw, 220px); }
.dm-kiosk .dm-ago { font-size: clamp(30px, 3.4cqw, 120px); }
.dm-kiosk .dm-note { font-size: clamp(16px, 1.5cqw, 52px); }
.dm-kiosk .dm-moment[data-state] .dm-next { display: none; }
/* Photographers stay credited (M29), large enough to read from the sofa. */
.dm-kiosk .dm-credit { font-size: clamp(11px, 0.9cqw, 30px); }
.dm-kiosk .dm-credit summary { display: none; }
.dm-kiosk .dm-credit-list { position: static; background: none; padding: 0; }
.dm-kiosk .dm-credit-list li { min-height: 0; }
.dm-kiosk-status {
  margin: 0;
  padding: 0.5em 1.1em;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--dm-text) 22%, transparent);
  background: rgb(var(--dm-ink) / 0.78);
  font-size: clamp(12px, 1.05cqw, 36px);
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.dm-kiosk-status[hidden] { display: none; }
/* On a TV the whole day fits without scrolling, in type read from across the room. */
.dm-kiosk .dm-day { width: min(62cqw, 100%); }
.dm-kiosk .dm-items { max-height: 56cqh; overflow: hidden; }
.dm-kiosk .dm-day-label { font-size: clamp(13px, 1.1cqw, 40px); }
.dm-kiosk .dm-item-time { font-size: clamp(22px, 2.6cqw, 92px); }
.dm-kiosk .dm-item-title { font-size: clamp(16px, 1.8cqw, 64px); }
.dm-kiosk .dm-item-place, .dm-kiosk .dm-item-text { font-size: clamp(13px, 1.2cqw, 42px); }
.dm-kiosk .dm-item-tag { font-size: clamp(11px, 1cqw, 36px); }

@media (prefers-reduced-motion: reduce) {
  .dm-video, .dm-pausevideo { display: none; }
  .dm-kb .dm-slide.is-active img, .dm-moment.is-active .dm-plane, .dm-spark { animation: none; }
  .dm-spark { display: none; }
  .dm-slide, .dm-dot, .dm-tr-bloom .dm-slide, .dm-own { transition: none; }
  .dm-tr-bloom .dm-slide { transform: none; }
  .dm-track { scroll-behavior: auto; }
  .dm-unveil .dm-veil { display: none; }
  .dm-unveil .dm-content { animation: none; }
  .dm-kiosk .dm-top, .dm-kiosk .dm-content { transition: none; }
  .dm-item { transition: none; }
}
`;
