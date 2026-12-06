// A deck as an app on the Home Screen (M19): its web app manifest and its icons, cut from its
// first stored photograph at the focus point. Without a photograph or a painter, Daymark's mark.
import type { PresentedDeck } from '@daymark/core';
import { variantKey, type IconRenderer, type IconSize, type ObjectStore } from '@daymark/storage';

/** The photograph a deck's icon is cut from: the first upload or library picture it shows. */
export type IconSource = { key: string; focus: { x: number; y: number } };

export function iconSource(deck: PresentedDeck): IconSource | null {
  // The deck's own photographs (M44) come after its moments'.
  for (const image of [...deck.events.flatMap((e) => e.images), ...(deck.backdrop?.images ?? [])]) {
    if (image.source.kind !== 'url') return { key: image.source.key, focus: image.focus };
  }
  return null;
}

/** A short name for the icon's picture, so a new photograph or focus gets a new address. */
export async function iconVersion(source: IconSource): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([source.key, source.focus.x, source.focus.y]),
  );
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The deck's own icon addresses (`/d/<ref>/icon-512.png`), or null for Daymark's mark. */
export type DeckIcons = { path: (size: IconSize) => string } | null;

export async function deckIcons(deckPath: string, source: IconSource | null): Promise<DeckIcons> {
  if (!source) return null;
  const v = await iconVersion(source);
  return {
    path: (size) =>
      `${deckPath}/${size === 180 ? 'apple-touch-icon' : `icon-${String(size)}`}.png?v=${v}`,
  };
}

/**
 * The manifest that makes “Add to Home Screen” open this deck full screen, under its own name.
 * Its scope is the deck's address, so its moments open inside the app too.
 */
export function deckManifest({
  deckPath,
  name,
  description,
  color,
  icons,
}: {
  deckPath: string;
  name: string;
  description: string;
  color: string;
  icons: DeckIcons;
}) {
  return {
    id: deckPath,
    name,
    short_name: name.length > 24 ? `${name.slice(0, 23).trimEnd()}…` : name,
    description,
    start_url: deckPath,
    scope: deckPath,
    display: 'fullscreen',
    display_override: ['fullscreen', 'standalone'],
    background_color: color,
    theme_color: color,
    icons: icons
      ? [
          { src: icons.path(192), sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: icons.path(512), sizes: '512x512', type: 'image/png', purpose: 'any' },
          // A photograph fills any mask's shape; the focus point sits in its middle.
          { src: icons.path(512), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      : [
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
  };
}

/**
 * Paints icons and keeps the latest few, so a deck's icons are cut once. Each is cut from the
 * stored 1280-pixel size, which is enough for 512 and much quicker to read than the largest.
 */
export function iconPainter(render: IconRenderer, store: ObjectStore, keep = 64) {
  const painted = new Map<string, Promise<Uint8Array | null>>();
  return (source: IconSource, size: IconSize): Promise<Uint8Array | null> => {
    const id = JSON.stringify([source.key, source.focus, size]);
    let icon = painted.get(id);
    if (icon) {
      painted.delete(id);
    } else {
      icon = (async () => {
        const photo = await store.get(variantKey(source.key, 1280));
        return photo ? render(photo.body, source.focus, size) : null;
      })();
      // A failure isn't kept; the next request tries again.
      icon.then(
        (bytes) => bytes ?? painted.delete(id),
        () => painted.delete(id),
      );
    }
    painted.set(id, icon);
    while (painted.size > keep) {
      const oldest = painted.keys().next().value;
      if (oldest === undefined) break;
      painted.delete(oldest);
    }
    return icon;
  };
}
