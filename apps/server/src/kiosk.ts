// TV and kiosk mode (M36): what tells a screen on the wall that its deck changed. The page carries
// the version it was drawn from; the screen asks `/d/<deck>/kiosk.json` every few minutes and
// reloads when the answer differs, or when the deck is no longer open to it.
import type { Deck, InstanceSettings } from '@daymark/core';

/**
 * A short fingerprint of everything a deck page is drawn from: the deck with its moments and
 * photographs, and the instance's defaults. Web Crypto, so Node and Workers agree.
 */
export async function deckVersion(deck: Deck, settings: InstanceSettings): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([deck, settings]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
