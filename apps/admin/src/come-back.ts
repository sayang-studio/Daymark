// The page a visitor was asked to sign in on: a deck's guest book (M32), adding photos to a moment
// (M33) or reporting a deck (M38). A provider or a mailed link comes back to the dashboard, so the
// page is remembered on the way out and opened again there.

const KEY = 'daymark.come-back';
/** As long as a mailed sign-in link works. */
const KEEP_MS = 15 * 60_000;
const PAGE = /^\/(?:guestbook\/[^/]+(?:\/[^/]+)?|guest-photos\/[^/]+\/[^/]+|report\/[^/]+)$/;
/** Where a sign-in lands when it left the page: the dashboard, or the first deck's guide. */
const LANDINGS = new Set(['/', '/start', '/sign-in']);

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The browser's storage, or null where it is switched off: then people land on the dashboard. */
function browserStore(): Store | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** Remembers the page, when it is one visitors sign in on, as someone leaves it to sign in. */
export function rememberPage(page: string, now: number, store: Store | null = browserStore()) {
  try {
    if (PAGE.test(page)) store?.setItem(KEY, JSON.stringify({ page, at: now }));
  } catch {
    // Nothing is kept, then.
  }
}

/**
 * Someone is asked to sign in at `path`. Anywhere but on such a page, or on the sign-in page a
 * provider's refusal or the code step leads to, this is another sign-in: an older page is forgotten.
 */
export function askedToSignIn(path: string, store: Store | null = browserStore()): void {
  try {
    if (!PAGE.test(path) && path !== '/sign-in') store?.removeItem(KEY);
  } catch {
    // Nothing was kept, then.
  }
}

/** The page to open for someone just signed in at `path`, or null. Forgotten once asked for. */
export function takePage(
  path: string,
  now: number,
  store: Store | null = browserStore(),
): string | null {
  try {
    const kept = JSON.parse(store?.getItem(KEY) ?? 'null') as { page: string; at: number } | null;
    if (!kept) return null;
    store?.removeItem(KEY);
    const age = now - kept.at;
    const fresh = age >= 0 && age < KEEP_MS && PAGE.test(kept.page);
    return fresh && LANDINGS.has(path) ? kept.page : null;
  } catch {
    return null;
  }
}
