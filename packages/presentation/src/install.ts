// A public deck page as an app (M19): registers the offline worker, tells it what the page uses,
// and shows iOS visitors how to put the deck on their Home Screen.
import { SW_PATH, SW_SCOPE, pickSource } from './offline';

const HINT_KEY = 'daymark.install-hint';

/** Same-origin files the page has loaded, and the photograph size each slide would load. */
function pageFiles(): string[] {
  const urls = new Set<string>();
  for (const entry of performance.getEntriesByType('resource')) urls.add(entry.name);
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')) {
    urls.add(link.href);
  }
  const target = window.innerWidth * (window.devicePixelRatio || 1);
  for (const img of document.querySelectorAll<HTMLImageElement>('.dm-slide img')) {
    const chosen = img.srcset ? pickSource(img.srcset, target) : img.getAttribute('src');
    if (chosen) urls.add(new URL(chosen, location.href).href);
  }
  return [...urls].filter((u) => new URL(u).origin === location.origin);
}

/** Registers the worker and, once it runs, asks it to keep this page and its files. */
export function registerOffline(): void {
  if (!('serviceWorker' in navigator) || !document.querySelector('meta[name="daymark-offline"]')) {
    return;
  }
  const controlled = !!navigator.serviceWorker.controller;
  const send = () => {
    void navigator.serviceWorker.ready.then((registration) => {
      const page = new URL(location.href);
      page.hash = '';
      registration.active?.postMessage({
        type: 'save',
        page: page.href,
        urls: pageFiles(),
        controlled,
      });
    });
  };
  navigator.serviceWorker.register(SW_PATH, { scope: SW_SCOPE }).then(
    () => {
      if (document.readyState === 'complete') send();
      else window.addEventListener('load', send, { once: true });
    },
    () => undefined,
  );
}

/** Whether this is a browser on an iPhone or iPad, where adding to the Home Screen is manual. */
export function isIos(userAgent: string, platform: string, touchPoints: number): boolean {
  return /iP(hone|ad|od)/.test(userAgent) || (platform === 'MacIntel' && touchPoints > 1);
}

/** Shows the Home Screen hint on iOS, outside an installed deck, until it is dismissed. */
export function setUpInstallHint(): void {
  const hint = document.querySelector<HTMLElement>('[data-install-hint]');
  if (!hint) return;
  const installed =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  if (installed || window.top !== window.self) return;
  if (!isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)) return;
  const key = `${HINT_KEY}.${hint.dataset.installHint ?? ''}`;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    return;
  }
  hint.hidden = false;
  // The deck's words move up, clear of the hint, until it goes.
  document.body.classList.add('dm-hinted');
  hint.querySelector('button')?.addEventListener('click', () => {
    hint.hidden = true;
    document.body.classList.remove('dm-hinted');
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Private browsing may refuse; then it shows again next time.
    }
  });
}
