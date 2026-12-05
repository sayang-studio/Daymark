// The presentation's look, from the design canvas (docs/design.md). Tokens live here once; a
// moment's theme overrides --dm-accent, --dm-text, --dm-label and --dm-scrim on its section.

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
  --dm-text: var(--dm-cream);
  --dm-label: var(--dm-blush);
  --dm-scrim: 0.86;
  --dm-serif: 'Cormorant Garamond', 'Cormorant', Georgia, 'Times New Roman', serif;
  --dm-sans: 'Jost', 'Futura', system-ui, -apple-system, 'Segoe UI', sans-serif;
  position: relative;
  height: 100vh;
  height: 100dvh;
  width: 100%;
  overflow: hidden;
  background: rgb(var(--dm-ink));
  color: var(--dm-text);
  font-family: var(--dm-sans);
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
.dm-slide { position: absolute; inset: 0; opacity: 0; transition: opacity 1.8s ease; }
.dm-slide.is-active { opacity: 1; z-index: 1; }
.dm-slide img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  object-position: var(--fx, 50%) var(--fy, 50%);
  transform-origin: var(--fx, 50%) var(--fy, 50%);
}
.dm-kb .dm-slide.is-active img { animation: dm-kenburns 16s ease-in-out infinite alternate; }
@keyframes dm-kenburns {
  0% { transform: scale(1) translate(0, 0); }
  100% { transform: scale(1.12) translate(-1.5%, -1.5%); }
}
.dm-fallback {
  position: absolute;
  inset: -4%;
  background:
    radial-gradient(120% 70% at 70% 30%, rgb(var(--dm-ink) / 0) 0%, rgb(var(--dm-ink) / 0.55) 100%),
    linear-gradient(160deg, var(--dm-plum) 0%, var(--dm-rose) 48%, var(--dm-gold-soft) 72%, rgb(var(--dm-ink)) 100%);
}
.dm-scrim {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgb(var(--dm-ink) / 0.45) 0%,
    rgb(var(--dm-ink) / 0.05) 26%,
    rgb(var(--dm-ink) / 0.3) 58%,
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
  font-size: clamp(11px, 0.9cqw, 13px);
  letter-spacing: 0.36em;
  text-transform: uppercase;
  color: var(--dm-label);
}
.dm-headline {
  margin: 0 0 clamp(26px, 4.4cqh, 40px);
  max-width: 22ch;
  font-family: var(--dm-serif);
  font-weight: 500;
  font-size: clamp(30px, 4.45cqw, 64px);
  line-height: 1.1;
  text-wrap: balance;
  text-shadow: 0 2px 24px rgba(0, 0, 0, 0.35);
}
.dm-h-serif-italic { font-style: italic; }
.dm-h-sans { font-family: var(--dm-sans); font-weight: 300; letter-spacing: 0.01em; }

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
  font-family: var(--dm-serif);
  font-weight: 500;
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
  font-family: var(--dm-serif);
  font-size: clamp(36px, 4.45cqw, 64px);
  line-height: 1.1;
  color: var(--dm-accent);
  opacity: 0.65;
}
.dm-when {
  margin: 0;
  font-size: clamp(12px, 0.9cqw, 13px);
  letter-spacing: 0.14em;
  color: rgb(251 243 239 / 0.85);
}

/* The other countdown layouts; the full clock above is the default. */
.dm-big, .dm-split { display: flex; flex-direction: column; align-items: center; margin-bottom: clamp(20px, 3.3cqh, 30px); }
.dm-big-num, .dm-split-num, .dm-quiet-num {
  font-family: var(--dm-serif);
  font-weight: 500;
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
.dm-split-word { font-family: var(--dm-serif); font-style: italic; font-weight: 500; font-size: clamp(28px, 3.2cqw, 46px); }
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
  font-family: var(--dm-serif);
  font-weight: 500;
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

.dm-arrival { display: none; flex-direction: column; align-items: center; }
.dm-moment[data-state='arrived'] .dm-arrival { display: flex; }
.dm-moment[data-state='arrived'] .dm-counting { display: none; }
.dm-counting { display: flex; flex-direction: column; align-items: center; }
.dm-rule { width: 48px; height: 1px; background: var(--dm-accent); margin-bottom: 26px; }
.dm-arrived {
  margin: 0 0 16px;
  font-family: var(--dm-serif);
  font-style: italic;
  font-weight: 500;
  font-size: clamp(48px, 5cqw, 72px);
  line-height: 1;
  color: var(--dm-gold-soft);
}
.dm-since {
  margin: 0;
  font-size: clamp(11px, 0.9cqw, 13px);
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: rgb(251 243 239 / 0.82);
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
.dm-spark {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--dm-gold-soft);
  opacity: 0;
  animation: dm-rise 6s ease-in infinite;
}
@keyframes dm-rise {
  0% { transform: translateY(0); opacity: 0; }
  15% { opacity: 0.9; }
  100% { transform: translateY(-420px); opacity: 0; }
}

.dm-route { display: flex; align-items: center; gap: clamp(10px, 1.1cqw, 16px); margin-top: clamp(20px, 3cqh, 28px); }
.dm-city { font-size: clamp(11px, 0.9cqw, 13px); letter-spacing: 0.22em; }
.dm-arc { position: relative; width: clamp(132px, 15.3cqw, 220px); aspect-ratio: 220 / 36; }
.dm-arc svg.dm-arc-line { width: 100%; height: 100%; overflow: visible; display: block; }
.dm-via {
  position: absolute;
  top: -22px;
  left: 0;
  right: 0;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: var(--dm-gold-soft);
}
.dm-plane {
  position: absolute;
  top: 0;
  left: 0;
  width: 16px;
  height: 16px;
  fill: var(--dm-cream);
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
  color: var(--dm-blush);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dm-pos { font-size: clamp(12px, 0.9cqw, 13px); color: rgb(251 243 239 / 0.78); font-variant-numeric: lining-nums tabular-nums; }
.dm-ghost {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 20px;
  border-radius: 999px;
  border: 1px solid rgb(251 243 239 / 0.28);
  background: rgb(251 243 239 / 0.08);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-size: 12px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  cursor: pointer;
  flex: none;
}
.dm-ghost:hover, .dm-icon:hover { background: rgb(251 243 239 / 0.16); }
.dm-icon {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid rgb(251 243 239 / 0.28);
  background: rgb(251 243 239 / 0.06);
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
  background: rgb(251 243 239 / 0.4);
  transition: transform 0.35s ease, background-color 0.35s ease;
}
.dm-dotbtn[aria-current='true'] .dm-dot { background: var(--dm-accent); transform: scale(1.6); }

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
  color: var(--dm-blush);
  opacity: 0.75;
}
.dm-made:hover { opacity: 1; color: var(--dm-cream); }

.dm-sheet {
  margin: 0 0 0 auto;
  width: min(440px, 100%);
  max-width: 100%;
  height: 100%;
  max-height: 100%;
  border: 0;
  padding: 0;
  background: rgb(36 24 29 / 0.94);
  color: var(--dm-cream);
  font-family: var(--dm-sans);
}
.dm-sheet-body { min-height: 100%; padding: 36px 28px; }
.dm-sheet::backdrop { background: rgb(20 12 16 / 0.55); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.dm-sheet-head { display: flex; justify-content: space-between; align-items: center; padding: 0 8px; margin-bottom: 24px; }
.dm-sheet h2 { margin: 0; font-family: var(--dm-serif); font-style: italic; font-weight: 500; font-size: 32px; }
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
.dm-row:hover { background: rgb(251 243 239 / 0.08); }
.dm-row[aria-current='true'] { background: rgb(216 166 87 / 0.14); }
.dm-badge { width: 52px; font-family: var(--dm-serif); font-size: 30px; line-height: 1; color: var(--dm-gold); font-variant-numeric: lining-nums tabular-nums; flex: none; }
.dm-row-text { display: flex; flex-direction: column; gap: 4px; }
.dm-row-title { font-size: 16px; }
.dm-row-sub { font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #e6c6c5; }

.dm-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 32px; gap: 12px; }
.dm-empty p { margin: 0; color: rgb(251 243 239 / 0.8); }

@container dm-deck (max-width: 640px) {
  .dm-long { display: none; }
  .dm-short { display: inline; }
  .dm-arrows, .dm-made { display: none; }
  .dm-moment[data-state='arrived']:not(:last-child) .dm-next { display: flex; }
  .dm-ghost { padding: 0 14px; }
  .dm-ghost .dm-ghost-label { display: none; }
  .dm-dot { width: 6px; height: 6px; }
  .dm-plane { width: 13px; height: 13px; offset-path: path('M4,22 Q66,-14 128,22'); }
  .dm-cd-quiet .dm-content { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'route' 'eyebrow' 'headline' 'count' 'arrival'; }
  .dm-cd-quiet .dm-counting { justify-self: start; margin-top: 10px; }
  .dm-cd-quiet .dm-content { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 56px); }
  .dm-sheet-body { padding: 28px 16px; }
}

@media (prefers-reduced-motion: reduce) {
  .dm-kb .dm-slide.is-active img, .dm-moment.is-active .dm-plane, .dm-spark { animation: none; }
  .dm-spark { display: none; }
  .dm-slide, .dm-dot { transition: none; }
  .dm-track { scroll-behavior: auto; }
}
`;
