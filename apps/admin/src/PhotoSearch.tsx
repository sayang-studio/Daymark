// Photo search (M29): Unsplash and Pexels, when the server has a key for them. A chosen photograph
// goes on the moment as its https address with the photographer's credit, which the moment shows.
import type { ImageInput, PhotoProvider, PhotoResult } from '@daymark/core';
import { useState, type FormEvent } from 'react';

import { api } from './api';
import { Dialog, Icon, Photo } from './ui';

export const PROVIDER_NAMES: Record<PhotoProvider, string> = {
  unsplash: 'Unsplash',
  pexels: 'Pexels',
};

/** A search result as a moment's image: the picture, its words, and who to credit. */
export const asImage = (photo: PhotoResult): ImageInput => ({
  source: { kind: 'url', url: photo.url },
  ...(photo.alt ? { alt: photo.alt } : {}),
  credit: photo.credit,
});

export function PhotoSearch({
  providers,
  onPick,
  onClose,
}: {
  providers: readonly PhotoProvider[];
  onPick: (images: ImageInput[]) => void;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState<PhotoProvider>(providers[0] ?? 'unsplash');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PhotoResult[] | null>(null);
  const [page, setPage] = useState({ at: 1, of: 1 });
  const [chosen, setChosen] = useState<PhotoResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (at: number) => {
    if (!query.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const found = await api.searchPhotos(provider, query.trim(), at);
      setResults((r) => (at === 1 ? found.results : [...(r ?? []), ...found.results]));
      setPage({ at, of: found.pages });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t search.');
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChosen([]);
    void search(1);
  };
  const toggle = (photo: PhotoResult) =>
    setChosen((c) =>
      c.some((p) => p.id === photo.id) ? c.filter((p) => p.id !== photo.id) : [...c, photo],
    );
  const add = () => {
    // Unsplash asks to be told when one of its photographs is chosen.
    for (const photo of chosen) {
      if (photo.provider === 'unsplash') void api.photoChosen(photo.id).catch(() => undefined);
    }
    onPick(chosen.map(asImage));
  };

  return (
    <Dialog label="Search photographs" onClose={onClose} wide>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2>Search photographs</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <form className="url-row photo-search-form" role="search" onSubmit={submit}>
          {providers.length > 1 && (
            <select
              className="field photo-provider"
              aria-label="Where to search"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as PhotoProvider);
                setResults(null);
                setChosen([]);
              }}
            >
              {providers.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_NAMES[p]}
                </option>
              ))}
            </select>
          )}
          <input
            className="field"
            type="search"
            aria-label={`Search ${PROVIDER_NAMES[provider]}`}
            placeholder="Lisbon at night"
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-quiet" type="submit" disabled={busy || !query.trim()}>
            Search
          </button>
        </form>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {results?.length === 0 && <p className="hint">Nothing found. Try other words.</p>}
        {results && results.length > 0 && (
          <div className="library-scroll">
            <ul className="library-grid" aria-label="Results">
              {results.map((photo) => {
                const on = chosen.some((p) => p.id === photo.id);
                return (
                  <li key={photo.id} className="photo-result">
                    <button
                      type="button"
                      className="library-item"
                      aria-pressed={on}
                      aria-label={`${photo.alt || 'Photograph'}, by ${photo.credit.name}`}
                      onClick={() => toggle(photo)}
                    >
                      <Photo src={photo.thumb} alt="" />
                      {on && (
                        <span className="library-check" aria-hidden="true">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                    </button>
                    <span className="hint photo-by">{photo.credit.name}</span>
                  </li>
                );
              })}
            </ul>
            {page.at < page.of && (
              <div>
                <button
                  className="btn btn-quiet"
                  disabled={busy}
                  onClick={() => void search(page.at + 1)}
                >
                  Show more
                </button>
              </div>
            )}
          </div>
        )}
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <span className="hint">
            Photographs from {PROVIDER_NAMES[provider]}. The moment credits the photographer.
          </span>
          <div className="actions">
            <button className="btn btn-quiet" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={chosen.length === 0} onClick={add}>
              {chosen.length > 1 ? `Add ${String(chosen.length)} photographs` : 'Add'}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
