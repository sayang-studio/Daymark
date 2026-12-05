// TV and kiosk mode (M36): a deck left running on a screen for weeks. The deck's own script moves
// it on (`advanceEvery`); this keeps the screen awake, drifts the words a few pixels so nothing
// burns into an OLED or e-ink panel, says when it is paused or offline, and keeps the page fresh:
// a reload once a day, after a reconnect, and when the server says the deck changed or closed.
import type { MountOptions } from './browser';

/** How often a kiosk asks whether its deck changed. */
export const KIOSK_POLL_MS = 3 * 60_000;
/** A kiosk reloads after this long, whatever happens, so it picks up a new version of Daymark. */
export const KIOSK_RELOAD_MS = 24 * 60 * 60_000;
/** How often, and how far at most in each direction, the words drift. */
export const DRIFT_EVERY_MS = 60_000;
export const DRIFT_PX = 12;

/**
 * Where the words sit at step `n`: a slow figure that never repeats quickly and stays within
 * `DRIFT_PX` of where they were drawn, in whole pixels.
 */
export function driftOffset(n: number): { x: number; y: number } {
  return {
    x: Math.round(DRIFT_PX * Math.sin(n * 0.37)),
    y: Math.round(DRIFT_PX * Math.sin(n * 0.23 + 1)),
  };
}

/** What a kiosk does with the server's answer about its deck: nothing, or load the page again. */
export function pollVerdict(
  current: string,
  answer: { status: number; version?: unknown },
): 'keep' | 'reload' {
  // Gone or closed to this screen: the reload shows the gate or the missing page instead.
  if (answer.status === 404 || answer.status === 401 || answer.status === 403) return 'reload';
  if (answer.status !== 200 || typeof answer.version !== 'string') return 'keep';
  return answer.version === current ? 'keep' : 'reload';
}

/**
 * Starts the kiosk's own work for one deck and returns what `mountDeck` needs from it. `reveal`
 * is what a covered moment's reveal does, as on the deck page.
 */
export function startKiosk(root: HTMLElement, reveal: () => void): MountOptions {
  const seconds = Number(root.dataset.kiosk) || 60;
  const version = root.dataset.kioskVersion ?? '';
  const poll = root.dataset.kioskPoll;
  const status = root.querySelector<HTMLElement>('[data-kiosk-status]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let paused = false;
  let offline = !navigator.onLine;

  const show = () => {
    if (!status) return;
    const text = offline ? 'Offline · still counting' : paused ? 'Paused' : '';
    status.textContent = text;
    status.hidden = text === '';
  };

  const loaded = Date.now();
  const due = loaded + KIOSK_RELOAD_MS + Math.random() * 10 * 60_000;
  let reloading = 0;
  const reload = () => {
    // Once at a time; a reload the browser dropped may be tried again a minute later.
    if (Date.now() - reloading < 60_000 || !navigator.onLine) return;
    reloading = Date.now();
    location.reload();
  };

  // Keep the screen on where the browser allows it; it lets go whenever the page is hidden.
  type Lock = { released: boolean };
  const wake = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Lock> } })
    .wakeLock;
  let lock: Lock | null = null;
  const keepAwake = () => {
    if (!wake || document.hidden || (lock && !lock.released)) return;
    wake.request('screen').then(
      (l) => (lock = l),
      () => undefined,
    );
  };
  keepAwake();
  document.addEventListener('visibilitychange', () => {
    keepAwake();
    if (!document.hidden) void check();
  });

  // A TV browser opens a page in a window; the first press of a key or a tap may make it full
  // screen (browsers allow it only then).
  const fullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  };
  document.addEventListener('keydown', fullScreen, { once: true });
  document.addEventListener('pointerdown', fullScreen, { once: true });

  // Burn-in: the words drift a few pixels every minute, gliding, or under reduced motion only
  // when the moment changes, as a cut.
  let step = 0;
  const shift = () => {
    step += 1;
    const { x, y } = driftOffset(step);
    root.style.setProperty('--dm-drift-x', `${String(x)}px`);
    root.style.setProperty('--dm-drift-y', `${String(y)}px`);
  };
  window.setInterval(() => {
    if (!reduced.matches) shift();
  }, DRIFT_EVERY_MS);

  // Fresh: the deck's version every few minutes, a reload once a day and after a reconnect.
  const check = async () => {
    if (!poll || !navigator.onLine) return;
    try {
      const response = await fetch(poll, { cache: 'no-store', credentials: 'same-origin' });
      const body: { version?: unknown } =
        response.status === 200 ? ((await response.json()) as { version?: unknown }) : {};
      offline = false;
      show();
      if (pollVerdict(version, { status: response.status, ...body }) === 'reload') reload();
    } catch {
      offline = true;
      show();
    }
  };
  // The daily reload waits for the network, and is tried again at each poll until it happens.
  window.setInterval(() => {
    if (Date.now() >= due) reload();
    else void check();
  }, KIOSK_POLL_MS);
  window.addEventListener('offline', () => {
    offline = true;
    show();
  });
  window.addEventListener('online', () => {
    offline = false;
    show();
    // A moment later, so the connection has settled.
    window.setTimeout(reload, 3000);
  });
  show();

  return {
    advanceEvery: seconds * 1000,
    remote: true,
    onReveal: reveal,
    onPause: (value) => {
      paused = value;
      show();
    },
    onMove: () => {
      if (reduced.matches) shift();
    },
  };
}
