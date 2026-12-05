// TV and kiosk mode (M36): what tells a screen on the wall that its deck changed. The page carries
// the version it was drawn from; the screen asks `/d/<deck>/kiosk.json` every few minutes and
// reloads when the answer differs, or when the deck is no longer open to it.
import type { PresentedDeck } from '@daymark/core';

/**
 * A short fingerprint of the deck as a visitor sees it now (`presentDeck`): its moments in order,
 * with the instance's defaults applied, and the kiosk's pace. So it changes when a moment passes or is hidden, and never
 * tells a screen about a hidden or covered moment it can't see. Web Crypto, so Node and Workers
 * agree.
 */
export async function deckVersion(deck: PresentedDeck, kioskSeconds: number): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([deck, kioskSeconds]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
