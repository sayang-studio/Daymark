import type { LibraryImage } from '@daymark/core';
import { useEffect, useState } from 'react';

import { api } from './api';
import { mediaUrl } from './media';
import { Dialog, Icon, Photo } from './ui';

/** Picks one or more images from the library, collection by collection. */
export function LibraryPicker({
  onPick,
  onClose,
}: {
  onPick: (images: LibraryImage[]) => void;
  onClose: () => void;
}) {
  const [images, setImages] = useState<LibraryImage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);

  useEffect(() => {
    api
      .library()
      .then(setImages, (err: unknown) =>
        setError(err instanceof Error ? err.message : 'Couldn’t load the library.'),
      );
  }, []);

  const collections = [...new Set((images ?? []).map((i) => i.collection))];
  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Dialog label="Choose from the library" onClose={onClose} wide>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2>Choose from the library</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {images === null && !error && <p className="hint">Loading the library…</p>}
        {images?.length === 0 && (
          <p className="hint">The library is empty. An admin can add images to it.</p>
        )}
        <div className="library-scroll">
          {collections.map((name) => (
            <section key={name} className="field-group">
              <h3 className="lbl">{name}</h3>
              <ul className="library-grid">
                {(images ?? [])
                  .filter((i) => i.collection === name)
                  .map((image) => {
                    const on = chosen.includes(image.id);
                    return (
                      <li key={image.id}>
                        <button
                          type="button"
                          className="library-item"
                          aria-pressed={on}
                          aria-label={image.alt ?? 'Library image'}
                          onClick={() => toggle(image.id)}
                        >
                          <Photo src={mediaUrl({ kind: 'library', key: image.key }, 640)} alt="" />
                          {on && (
                            <span className="library-check" aria-hidden="true">
                              <Icon name="check" size={14} />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))}
        </div>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={chosen.length === 0}
            onClick={() =>
              onPick(chosen.flatMap((id) => (images ?? []).filter((i) => i.id === id)))
            }
          >
            {chosen.length > 1 ? `Add ${String(chosen.length)} images` : 'Add'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
