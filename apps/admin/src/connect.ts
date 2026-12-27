// Signing in to the Android app (M49) through this browser: what the app asked for, remembered
// while someone signs in by a provider or a mailed link, and the address that leads back to it.
import { APP_REDIRECT, APP_VERIFIED_PATH } from '@daymark/core';

export type ConnectRequest = {
  challenge: string;
  state: string;
  /** The app also takes the way back on this server's own address (`back=link`). */
  link: boolean;
};

/** What the page sends the app: the code, and the app's own `state` so it knows it asked. */
export type ConnectAnswer = { code: string; state: string };

const KEY = 'daymark.connect';
/** As long as a mailed sign-in link works; after that the app has to ask again. */
const KEEP_MS = 15 * 60_000;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const STATE = /^[A-Za-z0-9_-]{16,128}$/;
const CODE = /^[A-Za-z0-9_-]{1,200}$/;
/** Where a sign-in lands when it left the page: the dashboard, or the first deck's guide. */
const RETURNS = new Set(['/', '/start', '/sign-in']);

/** The app's request in an address, or null when it isn't one. */
export function readConnect(search: string): ConnectRequest | null {
  const params = new URLSearchParams(search);
  const challenge = params.get('challenge') ?? '';
  const state = params.get('state') ?? '';
  const link = params.get('back') === 'link';
  return CHALLENGE.test(challenge) && STATE.test(state) ? { challenge, state, link } : null;
}

const answerQuery = ({ code, state }: ConnectAnswer) =>
  `code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;

/** The app's address with the answer, on its own scheme: every version and every server. */
export const connectUrl = (answer: ConnectAnswer): string =>
  `${APP_REDIRECT}?${answerQuery(answer)}`;

/**
 * The same on this server's own address, which Android gives no other app once it has verified it.
 * The answer sits behind `#`: a browser that keeps the address asks the server for the page, and
 * never sends that part, so the code stays out of every log.
 */
export const verifiedConnectUrl = (origin: string, answer: ConnectAnswer): string =>
  `${origin}${APP_VERIFIED_PATH}#${answerQuery(answer)}`;

/** The answer behind the `#` of a verified address the browser kept, or null when there is none. */
export function readAnswer(hash: string): ConnectAnswer | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const code = params.get('code') ?? '';
  const state = params.get('state') ?? '';
  return CODE.test(code) && STATE.test(state) ? { code, state } : null;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The browser's storage, or null where it is switched off: then only an unbroken sign-in works. */
function browserStore(): Store | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** The request to finish on this page: the one in the address, or one remembered a moment ago. */
export function pendingConnect(
  path: string,
  search: string,
  now: number,
  signedIn: boolean,
  store: Store | null = browserStore(),
): ConnectRequest | null {
  try {
    if (path === '/connect') {
      const asked = readConnect(search);
      if (asked) {
        // Remembered only for a sign-in still to come: closing the tab later leaves nothing.
        if (signedIn) store?.removeItem(KEY);
        else store?.setItem(KEY, JSON.stringify({ ...asked, at: now }));
        return asked;
      }
    } else if (!RETURNS.has(path)) return null;
    const kept = JSON.parse(store?.getItem(KEY) ?? 'null') as
      (ConnectRequest & { at: number }) | null;
    if (!kept) return null;
    const age = now - kept.at;
    if (
      !(age >= 0 && age < KEEP_MS) ||
      !CHALLENGE.test(kept.challenge) ||
      !STATE.test(kept.state)
    ) {
      store?.removeItem(KEY);
      return null;
    }
    return { challenge: kept.challenge, state: kept.state, link: kept.link === true };
  } catch {
    return null;
  }
}

/** Once the code is made, or someone chose to stay on the web. */
export function forgetConnect(store: Store | null = browserStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing was kept, then.
  }
}
