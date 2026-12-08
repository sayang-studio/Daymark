// Picking an image from the library, by collection or by searching.
import type { LibraryCollection, LibraryImage } from '@daymark/core';
import { useEffect, useState } from 'react';

import { api } from './api';
import { highlight } from './CollectionCombobox';
import { mediaUrl } from './media';
import { Dialog, Icon, Photo } from './ui';

/** The images whose collection or description holds `query`, whatever its case. */
export function searchLibrary(images: readonly LibraryImage[], query: string): LibraryImage[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...images];
  return images.filter(
    (i) => i.collection.toLowerCase().includes(q) || (i.alt ?? '').toLowerCase().includes(q),
  );
}

/**
 * Picks one or more images from the library (M43): the collections by their cover and in the
 * library's order, then a collection's images; a search looks across names and descriptions.
 */
export function LibraryPicker({
  onPick,
  onClose,
}: {
  onPick: (images: LibraryImage[]) => void;
  onClose: () => void;
}) {
  const [collections, setCollections] = useState<LibraryCollection[] | null>(null);
  const [images, setImages] = useState<LibraryImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<LibraryCollection | null>(null);

  useEffect(() => {
    Promise.all([api.collections(), api.library()]).then(
      ([c, i]) => {
        setCollections(c.filter((x) => x.count > 0));
        setImages(i);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : 'Couldn’t load the library.'),
    );
  }, []);

  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const searching = query.trim() !== '';
  const shown = searching
    ? searchLibrary(images, query)
    : open
      ? images.filter((i) => i.collectionId === open.id)
      : [];
  const tiles = collections ?? [];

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
        {collections === null && !error && <p className="hint">Loading the library…</p>}
        {collections?.length === 0 && (
          <p className="hint">The library is empty. An admin can add images to it.</p>
        )}
        {tiles.length > 0 && (
          <div className="library-search">
            <label className="sr-only" htmlFor="library-search">
              Search the library
            </label>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="6" />
              <path d="M20 20l-4.5-4.5" />
            </svg>
            <input
              id="library-search"
              autoFocus
              className="field"
              type="search"
              placeholder="Search collections and descriptions"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        <div className="library-scroll">
          {!searching && !open && tiles.length > 0 && (
            <ul className="collection-tiles" aria-label="Collections">
              {tiles.map((c) => (
                <li key={c.id}>
                  <button type="button" className="collection-tile" onClick={() => setOpen(c)}>
                    <span className="tile-photo">
                      {c.cover && (
                        <Photo src={mediaUrl({ kind: 'library', key: c.cover.key }, 640)} alt="" />
                      )}
                      <span className="tile-name">{c.name}</span>
                    </span>
                    <span className="hint">
                      {c.count} {c.count === 1 ? 'image' : 'images'}
                      {chosen.some((id) => images.find((i) => i.id === id)?.collectionId === c.id)
                        ? ' · some chosen'
                        : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(searching || open) && (
            <div className="field-group">
              <div className="actions" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    setOpen(null);
                    setQuery('');
                  }}
                >
                  <Icon name="back" />
                  All collections
                </button>
                <span className="hint" role="status">
                  {searching
                    ? `${String(shown.length)} ${shown.length === 1 ? 'image matches' : 'images match'} “${query.trim()}”`
                    : `${open?.name ?? ''} · ${String(shown.length)} ${shown.length === 1 ? 'image' : 'images'}`}
                </span>
              </div>
              <ul className="library-grid">
                {shown.map((image) => {
                  const on = chosen.includes(image.id);
                  return (
                    <li key={image.id}>
                      <button
                        type="button"
                        className="library-item"
                        aria-pressed={on}
                        aria-label={`${image.alt ?? 'Library image'}, ${image.collection}`}
                        onClick={() => toggle(image.id)}
                      >
                        <Photo src={mediaUrl({ kind: 'library', key: image.key }, 640)} alt="" />
                        {on && (
                          <span className="library-check" aria-hidden="true">
                            <Icon name="check" size={14} />
                          </span>
                        )}
                      </button>
                      {searching && (
                        <span className="hint">
                          {highlight(image.alt ?? image.collection, query)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={chosen.length === 0}
            onClick={() => onPick(chosen.flatMap((id) => images.filter((i) => i.id === id)))}
          >
            {chosen.length > 1 ? `Add ${String(chosen.length)} images` : 'Add'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
