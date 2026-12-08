// The dialog for one photograph's details: its focal point and its words for screen readers.
import type { ImageInput } from '@daymark/core';
import { useState } from 'react';

import { mediaUrl } from './media';
import { Dialog, Icon } from './ui';

type Focus = { x: number; y: number };
const CENTRE: Focus = { x: 0.5, y: 0.5 };
const clamp = (n: number) => Math.min(1, Math.max(0, Math.round(n * 100) / 100));

/**
 * The details of one photograph: the point to keep in view when it is cropped (click the
 * picture, or nudge with the arrow keys), and the words a screen reader says for it.
 */
export function PhotoDialog({
  image,
  onSave,
  onClose,
}: {
  image: ImageInput;
  onSave: (image: ImageInput) => void;
  onClose: () => void;
}) {
  const [focus, setFocus] = useState<Focus>(image.focus ?? CENTRE);
  const [alt, setAlt] = useState(image.alt ?? '');
  // A video (M27) plays on a loop or once, like a Live Photo.
  const [plays, setPlays] = useState(image.video?.kind ?? 'loop');
  const what = image.video ? 'Video' : 'Photograph';
  const src = mediaUrl(image.source, 1280);
  const position = `${String(focus.x * 100)}% ${String(focus.y * 100)}%`;

  const save = () => {
    onSave({
      source: image.source,
      ...(image.credit ? { credit: image.credit } : {}),
      ...(image.video ? { video: { ...image.video, kind: plays } } : {}),
      ...(focus.x === 0.5 && focus.y === 0.5 ? {} : { focus }),
      ...(alt.trim() ? { alt: alt.trim() } : {}),
    });
  };

  return (
    <Dialog label={`${what} details`} onClose={onClose} wide>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2>{what} details</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="focus-row">
          <div className="field-group" style={{ flex: '1 1 260px' }}>
            <span className="lbl" id="focus-label">
              Keep in view
            </span>
            <button
              type="button"
              className="focus-pick"
              aria-labelledby="focus-label"
              aria-describedby="focus-hint"
              onClick={(e) => {
                // Enter and Space also click; keep the point the arrow keys set.
                if (e.detail === 0) return;
                const box = e.currentTarget.getBoundingClientRect();
                if (box.width === 0) return;
                setFocus({
                  x: clamp((e.clientX - box.left) / box.width),
                  y: clamp((e.clientY - box.top) / box.height),
                });
              }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.1 : 0.02;
                const moves: Record<string, Focus> = {
                  ArrowLeft: { x: focus.x - step, y: focus.y },
                  ArrowRight: { x: focus.x + step, y: focus.y },
                  ArrowUp: { x: focus.x, y: focus.y - step },
                  ArrowDown: { x: focus.x, y: focus.y + step },
                };
                const next = moves[e.key];
                if (next) {
                  e.preventDefault();
                  setFocus({ x: clamp(next.x), y: clamp(next.y) });
                }
              }}
            >
              <img src={src} alt="" />
              <span
                className="focus-dot"
                style={{ left: `${String(focus.x * 100)}%`, top: `${String(focus.y * 100)}%` }}
              />
            </button>
            <span className="hint" id="focus-hint">
              Click the part that must stay in view, or use the arrow keys. Now{' '}
              {String(Math.round(focus.x * 100))}% across, {String(Math.round(focus.y * 100))}%
              down.
            </span>
          </div>
          <div className="field-group" style={{ flex: '0 0 auto' }}>
            <span className="lbl">On a phone</span>
            <span className="crop crop-phone" aria-hidden="true">
              <img src={src} alt="" style={{ objectPosition: position }} />
            </span>
            <span className="lbl">On a screen</span>
            <span className="crop crop-wide" aria-hidden="true">
              <img src={src} alt="" style={{ objectPosition: position }} />
            </span>
          </div>
        </div>
        {image.video && (
          <div className="field-group">
            <span className="lbl" id="plays-label">
              Plays
            </span>
            <div className="seg" role="group" aria-labelledby="plays-label">
              <button
                type="button"
                aria-pressed={plays === 'loop'}
                onClick={() => setPlays('loop')}
              >
                On a loop
              </button>
              <button
                type="button"
                aria-pressed={plays === 'live'}
                onClick={() => setPlays('live')}
              >
                Once
              </button>
            </div>
            <span className="hint">
              Muted, after its first frame. Visitors who prefer less motion or save data see the
              still.
            </span>
          </div>
        )}
        <div className="field-group">
          <label className="lbl" htmlFor="photo-alt">
            Description
          </label>
          <input
            className="field"
            id="photo-alt"
            maxLength={200}
            placeholder="Snow on the roofs of the old town"
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
          />
          <span className="hint">
            Read aloud to people who can’t see the {image.video ? 'video' : 'photograph'}.
          </span>
        </div>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </Dialog>
  );
}
