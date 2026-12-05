// The editor's live preview: the real presentation, rendered from the unsaved deck.
import { presentDeck, type Deck, type ImageSource, type InstanceSettings } from '@daymark/core';
import { DECK_CSS, deckFonts, renderDeck } from '@daymark/presentation';
import { mountDeck } from '@daymark/presentation/browser';
import { loadFonts } from './fonts';
import { mediaUrl } from './media';
import { useEffect, useRef, useState } from 'react';

const imageUrl = (source: ImageSource) => mediaUrl(source, 1280);
const videoUrl = (source: ImageSource, format: 'mp4' | 'webm', size: number) =>
  source.kind === 'url' ? null : mediaUrl(source, size).replace('?w=', `?f=${format}&w=`);

let styled = false;
function addDeckStyles() {
  if (styled) return;
  styled = true;
  const style = document.createElement('style');
  style.textContent = DECK_CSS;
  document.head.append(style);
}

export function Preview({
  deck,
  settings,
  selectedId,
  fill = false,
  uncover = false,
}: {
  deck: Deck;
  /** Shows covered moments (M25) as they will be: for owners and editors, never for viewers. */
  uncover?: boolean;
  settings: InstanceSettings;
  selectedId: string | null;
  /** Fill the box it is in, without the size switch: the phone's full-screen preview (M19). */
  fill?: boolean;
}) {
  const [size, setSize] = useState<'phone' | 'desktop'>('phone');
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    addDeckStyles();
    const el = host.current;
    if (!el) return;
    // Re-rendering on every keystroke would restart the slideshow; wait for a pause.
    let stop: () => void = () => undefined;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const presented = presentDeck(deck, settings, now, { uncover });
      loadFonts(deckFonts(presented));
      const index = presented.events.findIndex((e) => e.id === selectedId);
      el.innerHTML = renderDeck(presented, {
        now,
        imageUrl,
        videoUrl,
        embedded: true,
        homeHref: null,
      });
      const root = el.firstElementChild;
      if (root instanceof HTMLElement) {
        stop = mountDeck(root, {
          useHash: false,
          keyboard: false,
          ...(index >= 0 ? { start: index } : {}),
        });
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [deck, settings, selectedId, size, uncover]);

  const hidden = selectedId !== null && !deck.events.find((e) => e.id === selectedId)?.visible;

  if (fill) {
    return (
      <div className="preview-fill">
        <div className="frame" ref={host} />
      </div>
    );
  }

  return (
    <aside className="preview" aria-label="Live preview">
      <div className="preview-head">
        <h2>Preview</h2>
        <div className="seg" role="group" aria-label="Preview size" style={{ padding: 3 }}>
          {(['phone', 'desktop'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={size === s}
              onClick={() => setSize(s)}
              style={{ minHeight: 32 }}
            >
              {s === 'phone' ? 'Phone' : 'Desktop'}
            </button>
          ))}
        </div>
      </div>
      <div className={size}>
        <div className="frame" ref={host} />
      </div>
      {hidden && <p className="hint">This moment is hidden, so the deck skips it.</p>}
    </aside>
  );
}
