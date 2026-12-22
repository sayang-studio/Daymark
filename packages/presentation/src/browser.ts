// Brings a server-rendered deck to life: live countdowns, the slideshow of the moment in view,
// and navigation by dots, buttons, the “All moments” list, keys and the hash in the address.

import { programmeDay, programmeState } from '@daymark/core/programme';
import { occurrence } from '@daymark/core/recurrence';

import { arrivedAgo, formatDate, formatWhen, inShort, pad2 } from './format';
import { startKiosk } from './kiosk';
import { countdownLabel, countdownView, THEME_PROPERTIES, type CountdownView } from './render';
import { videoControl } from './video';

export type MountOptions = {
  /** The clock; tests and the editor's preview may pass their own. */
  now?: () => number;
  /**
   * Keep the active moment in the address, so a copied link opens on it: `#3` on a deck's page;
   * on a moment's own page nothing while that moment shows, and another's id. Default true.
   */
  useHash?: boolean;
  /** Answer the arrow, page, Home and End keys. Off for a preview inside another page. */
  keyboard?: boolean;
  /** Open on this moment instead of the hash or the server's choice. */
  start?: number;
  /**
   * When a covered moment's reveal comes (M25): the page holds nothing of it, so the public page
   * asks the server again. Left out, as in the editor's preview, the cover just says “Opening…”.
   */
  onReveal?: () => void;
  /**
   * TV and kiosk mode (M36): moves to the next moment after this many milliseconds, back to the
   * first after the last, with a cut. A key that moves starts the wait again.
   */
  advanceEvery?: number;
  /** Also answers a TV remote: left and right, channel up and down, next, previous, play. */
  remote?: boolean;
  /** Told when the remote's OK or play button pauses or resumes moving on. */
  onPause?: (paused: boolean) => void;
  /** Told each time another moment comes into view. */
  onMove?: (index: number) => void;
  /**
   * Once a new day begins in one of the moments' zones (`data-fresh-until`), the server would draw
   * the deck anew: a memory, a later “days ago”, a re-sorted order. Public pages load again.
   */
  onNewDay?: () => void;
};

const REVEALED_KEY = 'daymark.revealed';

/** The moments this browser has already seen opened, so each reveal plays once. */
function seenReveals(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(REVEALED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberReveal(id: string): void {
  try {
    localStorage.setItem(REVEALED_KEY, JSON.stringify([...seenReveals(), id].slice(-500)));
  } catch {
    // Private modes may refuse storage; the reveal then plays again next time, which is fine.
  }
}

type Reload = { at: number; wait: number };

/**
 * Whether to load the page again for a reveal, given the last time it did: the reload to remember,
 * or null while it is too soon. A browser whose clock runs ahead finds the cover still there, so
 * each one waits twice as long as the one before, from a minute up to ten.
 */
export function revealReload(last: Reload | null, t: number): Reload | null {
  if (!last || t < last.at || t - last.at > last.wait * 2) return { at: t, wait: 60_000 };
  if (t - last.at < last.wait) return null;
  return { at: t, wait: Math.min(last.wait * 2, 600_000) };
}

/** A reload that waits its turn: a page asks once for each reveal, so it keeps at it itself. */
let waiting: number | null = null;

/**
 * Loads the page again for a reveal, a moment after it so a server clock a little behind has
 * caught up. Too soon after the last time, or offline, it does so later by itself.
 */
export function reloadForReveal(): void {
  if (waiting !== null) return;
  if (!navigator.onLine) {
    window.addEventListener('online', reloadForReveal, { once: true });
    return;
  }
  const key = 'daymark.reveal-reload';
  try {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<Reload> | null;
    const last = kept?.at && kept.wait ? { at: kept.at, wait: kept.wait } : null;
    const next = revealReload(last, Date.now());
    if (!next) {
      const soon = last ? last.at + last.wait - Date.now() : 0;
      waiting = window.setTimeout(() => {
        waiting = null;
        reloadForReveal();
      }, soon);
      return;
    }
    sessionStorage.setItem(key, JSON.stringify(next));
  } catch {
    return;
  }
  waiting = window.setTimeout(() => {
    waiting = null;
    location.reload();
  }, 1500);
}

/** Swaps the calendar link for a real button once there is a script to open the sheet. */
function calendarLinkToButton(root: ParentNode): void {
  const link = root.querySelector<HTMLAnchorElement>('a[data-cal]');
  if (!link) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = link.className;
  button.setAttribute('data-cal', '');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', link.getAttribute('aria-label') ?? '');
  button.append(...link.childNodes);
  link.replaceWith(button);
}

/** Whether the address is this moment's own page (`/d/<deck>/<moment>`). */
const isOwnPage = (moment: HTMLElement) =>
  !!moment.dataset.id && location.pathname.endsWith(`/${encodeURIComponent(moment.dataset.id)}`);

const NEXT_KEYS = new Set(['ArrowDown', 'PageDown', ' ', 'j']);
const PREV_KEYS = new Set(['ArrowUp', 'PageUp', 'k']);
// What a TV remote sends in a browser, beside the arrows (M36).
const REMOTE_NEXT = new Set(['ArrowRight', 'ChannelDown', 'MediaTrackNext', 'MediaFastForward']);
const REMOTE_PREV = new Set(['ArrowLeft', 'ChannelUp', 'MediaTrackPrevious', 'MediaRewind']);
const REMOTE_PAUSE = new Set(['Enter', 'MediaPlayPause', 'MediaPlay', 'MediaPause']);

/** Writes each counter of a moment's layout, touching only the ones that changed. */
function fill(moment: HTMLElement, view: CountdownView): void {
  for (const el of moment.querySelectorAll<HTMLElement>('[data-cd]')) {
    const value = view[el.dataset.cd as keyof CountdownView];
    if (value !== undefined && el.textContent !== value) el.textContent = value;
  }
}

/**
 * After a repeating moment's arrival day, moves it on to its next time: the countdown, its date
 * and any count of years. Returns false for a moment that happens once.
 */
function rollOver(moment: HTMLElement, t: number): boolean {
  const { first, zone, every, startYear } = moment.dataset;
  if (!first || !zone || (every !== 'year' && every !== 'month')) return false;
  const next = occurrence(
    {
      localDateTime: first,
      timeZone: zone,
      repeat: { every, ...(startYear ? { startYear: Number(startYear) } : {}) },
    },
    t,
  );
  moment.dataset.instant = String(next.instant);
  moment.dataset.until = String(next.until);
  moment.dataset.state = next.instant <= t ? 'arrived' : 'counting';
  const time = moment.querySelector('.dm-when time');
  if (time) {
    time.setAttribute('datetime', new Date(next.instant).toISOString());
    time.textContent = formatWhen(next.instant, zone);
  }
  const date = moment.querySelector('[data-date]');
  if (date) date.textContent = formatDate(next.instant, zone);
  if (next.years !== null) {
    for (const el of moment.querySelectorAll('[data-years]')) el.textContent = String(next.years);
  }
  // Its programme (M34) moves to the next day with it, at the same wall-clock times.
  const items = [...moment.querySelectorAll<HTMLElement>('.dm-item')];
  if (moment.dataset.dayStart && items.length > 0) {
    const day = programmeDay(next.localDateTime.slice(0, 10), zone, {
      from: moment.dataset.dayFrom,
      items: items.map((li, i) => ({ id: String(i), time: li.dataset.time ?? '00:00', title: '' })),
    });
    moment.dataset.dayStart = String(day.start);
    moment.dataset.dayEnd = String(day.end);
    // Matched by id: on a daylight saving day the same wall-clock times may sort differently.
    for (const item of day.items) {
      const li = items[Number(item.id)];
      if (!li) continue;
      li.dataset.at = String(item.instant);
      li.querySelector('time')?.setAttribute('datetime', new Date(item.instant).toISOString());
    }
    const date = moment.querySelector('[data-day-date]');
    if (date) date.textContent = formatDate(day.start, zone);
  }
  return true;
}

/**
 * The day itself (M34): whether the moment's programme shows at `t`, and if so its marks brought
 * up to `t`: the item happening, the next with its small countdown, the past ones faded.
 */
function tickDay(moment: HTMLElement, t: number): boolean {
  const start = Number(moment.dataset.dayStart);
  const end = Number(moment.dataset.dayEnd);
  if (!start || !end) return false;
  const items = [...moment.querySelectorAll<HTMLElement>('.dm-item')];
  const state = programmeState(
    { start, end, items: items.map((li) => ({ instant: Number(li.dataset.at) })) },
    t,
  );
  if (!state.on) return false;
  moment.dataset.state = 'day';
  items.forEach((li, i) => {
    const role = i === state.current ? 'now' : i === state.next ? 'next' : '';
    li.classList.toggle('is-now', role === 'now');
    li.classList.toggle('is-next', role === 'next');
    li.classList.toggle('is-past', i < state.current);
    if (role === 'now') li.setAttribute('aria-current', 'time');
    else li.removeAttribute('aria-current');
    const tag = li.querySelector('[data-tag]');
    const text =
      role === 'now' ? 'Now' : role === 'next' ? `Next · ${inShort(Number(li.dataset.at), t)}` : '';
    if (tag && tag.textContent !== text) tag.textContent = text;
  });
  // When “now” moves on, the list shows it with the item before it: a TV can't scroll by hand.
  const list = moment.querySelector<HTMLElement>('.dm-items');
  const shownNow = String(state.current);
  if (list && list.dataset.now !== shownNow) {
    list.dataset.now = shownNow;
    const before = items[Math.max(0, state.current - 1)];
    if (before) list.scrollTop = state.current > 0 ? before.offsetTop : 0;
  }
  return true;
}

/**
 * Brings one moment's countdown up to `t`: the numbers, the switch to arrived, and a repeating
 * moment's move to its next time. Works on a deck's moment and on an embed (M14).
 */
function tickMoment(moment: HTMLElement, t: number, onReveal?: () => void): void {
  // A memory (M26) no longer counts; its “40 days ago” is as of the page.
  if (moment.dataset.state === 'memory') return;
  const until = Number(moment.dataset.until);
  const shown = moment.dataset.state;
  if ((shown === 'arrived' || shown === 'day') && until && until <= t) rollOver(moment, t);
  if (tickDay(moment, t)) return;
  const instant = Number(moment.dataset.instant);
  // The day is over (or not yet begun): back to the countdown's own states.
  if (moment.dataset.state === 'day') {
    moment.dataset.state = instant <= t ? 'arrived' : 'counting';
  }
  if (moment.dataset.state === 'arrived') {
    const since = moment.querySelector<HTMLElement>('[data-since]');
    const text = arrivedAgo(instant, t);
    if (since && since.textContent !== text) since.textContent = text;
    return;
  }
  if (instant <= t) {
    moment.dataset.state = 'arrived';
    fill(moment, countdownView(instant, instant));
    moment.querySelector('.dm-timer')?.removeAttribute('aria-label');
    if (moment.hasAttribute('data-covered')) onReveal?.();
    return;
  }
  fill(moment, countdownView(instant, t));
  const timer = moment.querySelector('.dm-timer');
  const headline = moment.dataset.label ?? moment.querySelector('.dm-headline')?.textContent ?? '';
  timer?.setAttribute('aria-label', countdownLabel(instant, t, headline));
}

/** Enhances one `[data-daymark-deck]` element; returns a function that stops it again. */
export function mountDeck(root: HTMLElement, options: MountOptions = {}): () => void {
  const now = options.now ?? (() => Date.now());
  const useHash = options.useHash ?? true;
  const keyboard = options.keyboard ?? true;
  const track = root.querySelector<HTMLElement>('[data-track]');
  const moments = [...root.querySelectorAll<HTMLElement>('.dm-moment')];
  if (!track || moments.length === 0) return () => undefined;

  const dots = [...root.querySelectorAll<HTMLElement>('.dm-dotbtn')];
  const rows = [...root.querySelectorAll<HTMLElement>('.dm-row')];
  const pos = root.querySelector<HTMLElement>('[data-pos]');
  const sheet = root.querySelector<HTMLDialogElement>('[data-sheet]');
  const calSheet = root.querySelector<HTMLDialogElement>('[data-cal-sheet]');
  if (calSheet) calendarLinkToButton(root);
  const remindSheet = root.querySelector<HTMLDialogElement>('[data-remind-sheet]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement | Document | Window,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
  ) => {
    target.addEventListener(type, handler as EventListener);
    cleanups.push(() => target.removeEventListener(type, handler as EventListener));
  };

  let active = -1;
  const prevArrow = root.querySelector<HTMLButtonElement>('.dm-arrows [data-go="prev"]');
  const nextArrow = root.querySelector<HTMLButtonElement>('.dm-arrows [data-go="next"]');
  let slideTimer: number | undefined;
  let deckTimer: number | undefined;
  let advanceTimer: number | undefined;
  let paused = false;
  // The deck's photographs (M44): one slideshow behind the moments, and each moment's own over it.
  const deckStage = root.querySelector<HTMLElement>('[data-backdrop] [data-deck-photos]');
  const ownLayers = new Map(
    [...root.querySelectorAll<HTMLElement>('[data-backdrop] [data-own]')].map((el) => [
      Number(el.dataset.own),
      el,
    ]),
  );
  /** Where the photographs in view are: the moment's own, else the deck's, else the moment. */
  const stageOf = (i: number): HTMLElement | undefined => {
    const moment = moments[i];
    if (!deckStage || moment?.hasAttribute('data-covered')) return moment;
    return ownLayers.get(i) ?? deckStage;
  };
  const videos = videoControl(root, () => stageOf(active), reduced);
  cleanups.push(() => videos.stop());

  const clamp = (i: number) => Math.min(moments.length - 1, Math.max(0, i));
  const go = (i: number, smooth = !reduced.matches) => {
    const target = moments[clamp(i)];
    if (target) track.scrollTo({ top: target.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
  };

  // A kiosk's next moment (M36): a cut, never a slide, so nothing sweeps across a TV.
  const scheduleAdvance = () => {
    window.clearTimeout(advanceTimer);
    const every = options.advanceEvery;
    if (!every || paused || moments.length < 2) return;
    advanceTimer = window.setTimeout(() => {
      go((active + 1) % moments.length, false);
      scheduleAdvance();
    }, every);
  };

  /** Moves a stage's slideshow on by one photograph. */
  const nextSlide = (stage: HTMLElement) => {
    const slides = [...stage.querySelectorAll<HTMLElement>('.dm-slide')];
    if (slides.length < 2) return;
    const current = slides.findIndex((s) => s.classList.contains('is-active'));
    slides[current]?.classList.remove('is-active');
    const next = slides[(current + 1) % slides.length];
    next?.classList.add('is-active');
    next?.querySelector('img')?.setAttribute('loading', 'eager');
    videos.update();
  };
  const every = (stage: HTMLElement, fallback?: HTMLElement) =>
    (Number(stage.dataset.slideSeconds ?? fallback?.dataset.slideSeconds) || 6) * 1000;

  // A moment's own photographs start again each time it comes into view.
  const runSlideshow = () => {
    window.clearInterval(slideTimer);
    const moment = moments[active];
    const stage = deckStage ? ownLayers.get(active) : moment;
    if (!moment || !stage || reduced.matches) return;
    if (stage.querySelectorAll('.dm-slide').length < 2) return;
    slideTimer = window.setInterval(
      () => {
        if (!document.hidden) nextSlide(stage);
      },
      every(stage, moment),
    );
  };

  // The deck's own keep their pace whatever the visitor does (M44); with less motion wished for,
  // they change only when the moment does.
  const runDeckSlideshow = () => {
    window.clearInterval(deckTimer);
    if (!deckStage || reduced.matches) return;
    deckTimer = window.setInterval(() => {
      if (!document.hidden) nextSlide(deckStage);
    }, every(deckStage));
  };

  // The first time this browser sees a moment that was covered, its doors open (M25).
  const unveil = (moment: HTMLElement | undefined) => {
    const id = moment?.dataset.revealed;
    if (!moment || !id || seenReveals().includes(id)) return;
    rememberReveal(id);
    if (!reduced.matches) moment.classList.add('dm-unveil');
  };

  // A moment's own page (M15) names it in the path. A number there would open whichever moment has
  // that place by then, so its other moments go by id; a covered one has none here (coveredMoment).
  const ownPage = moments.some(isOwnPage);
  const addressOf = (i: number) => {
    const moment = moments[i];
    if (!ownPage || !moment?.dataset.id) return `#${String(i + 1)}`;
    return isOwnPage(moment)
      ? location.pathname + location.search
      : `#${encodeURIComponent(moment.dataset.id)}`;
  };

  const setActive = (i: number) => {
    if (i === active) return;
    if (deckStage && reduced.matches && active !== -1) nextSlide(deckStage);
    active = i;
    ownLayers.forEach((layer, j) => layer.classList.toggle('is-shown', j === i));
    deckStage?.parentElement?.toggleAttribute(
      'data-past',
      moments[i]?.hasAttribute('data-past') ?? false,
    );
    moments.forEach((m, j) => m.classList.toggle('is-active', j === i));
    for (const list of [dots, rows]) {
      list.forEach((el, j) => el.setAttribute('aria-current', String(j === i)));
    }
    if (pos) pos.textContent = `${pad2(i + 1)} / ${pad2(moments.length)}`;
    // The deck doesn't wrap: at either end that arrow has nowhere to go. aria-disabled, not
    // disabled, so a keyboard user's focus stays on the button they just pressed.
    for (const [el, off] of [
      [prevArrow, i <= 0],
      [nextArrow, i >= moments.length - 1],
    ] as const) {
      if (off) el?.setAttribute('aria-disabled', 'true');
      else el?.removeAttribute('aria-disabled');
    }
    const style = moments[i]?.style;
    if (style) {
      for (const name of THEME_PROPERTIES) {
        root.style.setProperty(name, style.getPropertyValue(name));
      }
    }
    // Neighbours load before they are needed.
    for (const j of [i - 1, i + 1]) {
      (ownLayers.get(j) ?? moments[j])
        ?.querySelector('.dm-slide img')
        ?.setAttribute('loading', 'eager');
    }
    if (useHash) history.replaceState(null, '', addressOf(i));
    runSlideshow();
    videos.update();
    unveil(moments[i]);
    scheduleAdvance();
    options.onMove?.(i);
  };

  const freshUntil = Number(root.dataset.freshUntil) || 0;
  let newDay = false;
  const tick = () => {
    const t = now();
    for (const moment of moments) tickMoment(moment, t, options.onReveal);
    if (freshUntil && t >= freshUntil && !newDay) {
      newDay = true;
      options.onNewDay?.();
    }
  };

  // Open on the moment in the address, or the one the server chose; follow later changes to it.
  const hashIndex = () => {
    if (!useHash) return null;
    const named = moments.findIndex((m) => location.hash === `#${m.dataset.id ?? ''}`);
    if (named >= 0) return named;
    const match = /^#(\d+)$/.exec(location.hash);
    return match ? clamp(Number(match[1]) - 1) : null;
  };
  const start =
    options.start === undefined
      ? (hashIndex() ?? clamp(Number(root.dataset.opening) || 0))
      : clamp(options.start);

  // Until the track has shown the opening moment, or the visitor moves it, a busy browser may
  // still drop or redo the first scroll; then go back rather than follow it (and rewrite the
  // link's #3 to #1).
  let settled = false;
  const settle = () => (settled = true);
  for (const type of ['wheel', 'touchstart', 'pointerdown'] as const) on(root, type, settle);
  on(document, 'keydown', settle);

  // Which moment is in view: the one covering most of the track.
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          const i = moments.indexOf(entry.target as HTMLElement);
          if (!settled && i !== start) {
            go(start, false);
            continue;
          }
          settled = true;
          setActive(i);
        }
      }
    },
    { root: track, threshold: [0.6] },
  );
  moments.forEach((m) => observer.observe(m));
  cleanups.push(() => observer.disconnect());

  // The calendar sheet offers the moment in view, with the time it shows now.
  const openCalendar = () => {
    if (!calSheet) return;
    for (const panel of calSheet.querySelectorAll<HTMLElement>('[data-cal-for]')) {
      const shown = Number(panel.dataset.calFor) === active;
      panel.hidden = !shown;
      const when = panel.querySelector('[data-cal-when]');
      const time = moments[active]?.querySelector('.dm-when time')?.textContent;
      if (shown && when && time) when.textContent = time;
    }
    calSheet.showModal();
  };

  on(root, 'click', (event) => {
    const el = (event.target as Element).closest<HTMLElement>(
      '[data-go], [data-index], [data-all], [data-close], [data-cal]',
    );
    if (!el || !root.contains(el)) return;
    if (el.dataset.go === 'next') go(active + 1);
    else if (el.dataset.go === 'prev') go(active - 1);
    else if (el.dataset.index !== undefined) {
      if (sheet?.open) sheet.close();
      go(Number(el.dataset.index));
    } else if (el.hasAttribute('data-all')) sheet?.showModal();
    else if (el.hasAttribute('data-cal')) openCalendar();
    else if (el.hasAttribute('data-close')) el.closest('dialog')?.close();
  });
  for (const dialog of [sheet, calSheet, remindSheet]) {
    // A click on the backdrop lands on the dialog itself; its content fills it edge to edge.
    if (dialog) {
      on(dialog, 'click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    }
  }

  // An image that fails to load leaves its slideshow; the last one leaves the fallback behind.
  const onImageError = (event: Event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const slide = img.closest('.dm-slide');
    const stage = slide?.parentElement;
    if (!slide || !stage) return;
    const wasActive = slide.classList.contains('is-active');
    slide.remove();
    const rest = stage.querySelectorAll('.dm-slide');
    const own = stage.dataset.own;
    // A moment's own that all failed leave the deck's photographs (M44) showing instead.
    if (rest.length === 0 && own !== undefined) {
      ownLayers.delete(Number(own));
      stage.remove();
      // Its credits give way to the deck's, which name the photographs now showing.
      const moment = moments[Number(own)];
      moment?.querySelector('[data-credits="own"]')?.remove();
      moment?.querySelector<HTMLElement>('[data-credits="deck"]')?.removeAttribute('hidden');
    } else if (rest.length === 0) stage.innerHTML = '<div class="dm-fallback"></div>';
    else if (wasActive) rest[0]?.classList.add('is-active');
    runSlideshow();
    videos.update();
  };
  root.addEventListener('error', onImageError, true);
  cleanups.push(() => root.removeEventListener('error', onImageError, true));
  // Some may have failed before this script ran.
  for (const img of root.querySelectorAll<HTMLImageElement>('.dm-slide img')) {
    if (img.complete && img.naturalWidth === 0) onImageError({ target: img } as unknown as Event);
  }

  on(document, 'keydown', (event) => {
    if (!keyboard) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (sheet?.open || calSheet?.open || remindSheet?.open) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === ' ' && target?.closest('button, a')) return;
    const remote = options.remote === true;
    if (remote && REMOTE_PAUSE.has(event.key) && !target?.closest('button, a')) {
      event.preventDefault();
      paused = !paused;
      scheduleAdvance();
      options.onPause?.(paused);
      return;
    }
    let next: number | null = null;
    if (NEXT_KEYS.has(event.key) || (remote && REMOTE_NEXT.has(event.key))) next = active + 1;
    else if (PREV_KEYS.has(event.key) || (remote && REMOTE_PREV.has(event.key))) next = active - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = moments.length - 1;
    if (next === null) return;
    event.preventDefault();
    // A kiosk goes round, past the last moment to the first, and cuts rather than slides.
    if (remote) next = (next + moments.length) % moments.length;
    if (next === active) scheduleAdvance();
    go(next, remote ? false : undefined);
  });

  const onVisible = () => {
    if (!document.hidden) tick();
  };
  document.addEventListener('visibilitychange', onVisible);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisible));
  const onMotion = () => {
    runSlideshow();
    runDeckSlideshow();
  };
  reduced.addEventListener('change', onMotion);
  cleanups.push(() => reduced.removeEventListener('change', onMotion));

  if (useHash) {
    const onHash = () => {
      settle();
      const i = hashIndex();
      if (i !== null && i !== active) go(i);
    };
    window.addEventListener('hashchange', onHash);
    cleanups.push(() => window.removeEventListener('hashchange', onHash));
  }
  go(start, false);
  setActive(start);
  runDeckSlideshow();
  tick();
  const ticker = window.setInterval(tick, 1000);
  cleanups.push(() => {
    window.clearInterval(ticker);
    window.clearInterval(slideTimer);
    window.clearInterval(deckTimer);
    window.clearTimeout(advanceTimer);
  });

  return () => cleanups.forEach((stop) => stop());
}

/** How long a visitor leaves the deck alone before a new day's reload, and the least wait. */
const QUIET_MS = 10 * 60_000;
const AFTER_MIDNIGHT_MS = 60 * 60_000;

/**
 * Loads a deck's page again for a new day (M26) when no one is watching closely: at once when the
 * tab comes back from the background, else an hour after midnight (a New Year's countdown keeps
 * its celebration) once the deck has been left alone for ten minutes. Never offline, where the
 * reload would only find the kept copy. Returns a function that stops waiting.
 */
export function reloadForNewDay(
  now: () => number = () => Date.now(),
  reload: () => void = () => {
    // The server chooses the opening moment again: the order may have changed.
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  },
): () => void {
  const since = now();
  let touched = since;
  const touch = () => (touched = now());
  const go = () => {
    if (!navigator.onLine) return;
    stop();
    reload();
  };
  const onVisible = () => {
    if (!document.hidden) go();
  };
  const check = () => {
    const t = now();
    if (t - since >= AFTER_MIDNIGHT_MS && t - touched >= QUIET_MS) go();
  };
  const timer = window.setInterval(check, 60_000);
  const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
  for (const type of events) document.addEventListener(type, touch, { passive: true });
  document.addEventListener('visibilitychange', onVisible);
  const stop = () => {
    window.clearInterval(timer);
    for (const type of events) document.removeEventListener(type, touch);
    document.removeEventListener('visibilitychange', onVisible);
  };
  return stop;
}

/** Keeps an embedded moment's countdown running (M14); returns a function that stops it. */
export function mountEmbed(
  root: HTMLElement,
  now: () => number = () => Date.now(),
  onReveal: () => void = reloadForReveal,
): () => void {
  const tick = () => tickMoment(root, now(), onReveal);
  tick();
  const ticker = window.setInterval(tick, 1000);
  return () => window.clearInterval(ticker);
}

/** Mounts every deck and embed on the page; the public pages' script. */
export function mountAll(): void {
  document.querySelectorAll<HTMLElement>('[data-daymark-deck]').forEach((root) => {
    mountDeck(root, {
      ...(root.dataset.kiosk ? startKiosk(root, reloadForReveal) : { onReveal: reloadForReveal }),
      onNewDay: () => void reloadForNewDay(),
    });
  });
  document
    .querySelectorAll<HTMLElement>('[data-daymark-embed]')
    .forEach((root) => mountEmbed(root));
}
