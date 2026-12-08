// A combobox for picking or naming an image library collection, with matches highlighted as you
// type.
import type { LibraryCollection } from '@daymark/core';
import { useId, useRef, useState, type ReactNode } from 'react';

import { mediaUrl } from './media';
import { Icon } from './ui';

/** The collections whose name holds `query`, whatever its case, in the library's order. */
export function matchCollections(
  collections: readonly LibraryCollection[],
  query: string,
): LibraryCollection[] {
  const q = query.trim().toLowerCase();
  return q ? collections.filter((c) => c.name.toLowerCase().includes(q)) : [...collections];
}

/** `text` with the first `query` in it marked. */
export function highlight(text: string, query: string): ReactNode {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

/**
 * Picks a collection: an editable combobox with a list of the collections that match what is
 * typed (arrow keys, Enter, Escape), and, with `onCreate`, “Create collection ‘…’” last
 * (WAI-ARIA combobox pattern, list autocomplete).
 */
export function CollectionCombobox({
  label,
  collections,
  value,
  onChange,
  onCreate,
  exclude = [],
  placeholder = 'Choose a collection',
  hideLabel = false,
  up = false,
}: {
  label: string;
  collections: readonly LibraryCollection[];
  /** The chosen collection's id, or `null`. */
  value: string | null;
  onChange: (collection: LibraryCollection) => void;
  /** Makes a collection from the typed name; it is then chosen. */
  onCreate?: (name: string) => Promise<LibraryCollection>;
  /** Collections not to offer, such as the one an image is in already. */
  exclude?: readonly string[];
  placeholder?: string;
  hideLabel?: boolean;
  /** Opens the list above the field, for a field at the bottom of the screen. */
  up?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const chosen = collections.find((c) => c.id === value) ?? null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const text = query ?? chosen?.name ?? '';
  const offered = collections.filter((c) => !exclude.includes(c.id));
  const matches = matchCollections(offered, query ?? '');
  const typed = (query ?? '').trim();
  const canCreate =
    !!onCreate &&
    typed.length > 0 &&
    typed.length <= 60 &&
    !collections.some((c) => c.name.toLowerCase() === typed.toLowerCase());
  const count = matches.length + (canCreate ? 1 : 0);
  const optionId = (i: number) => `${id}-o${String(i)}`;

  const close = () => {
    setOpen(false);
    setQuery(null);
    setActive(0);
  };
  const choose = async (i: number) => {
    const match = matches[i];
    if (match) {
      onChange(match);
      close();
      return;
    }
    if (canCreate && onCreate && i === matches.length && !busy) {
      setBusy(true);
      setFailed(null);
      try {
        onChange(await onCreate(typed));
        close();
      } catch (err) {
        setFailed(err instanceof Error ? err.message : 'Couldn’t make the collection.');
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <div className={up ? 'combo combo-up' : 'combo'}>
      <label className={hideLabel ? 'sr-only' : 'lbl'} htmlFor={id}>
        {label}
      </label>
      <div className="combo-field">
        <input
          ref={input}
          id={id}
          className="field"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open && count > 0 ? optionId(active) : undefined}
          aria-busy={busy || undefined}
          placeholder={placeholder}
          maxLength={60}
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onClick={() => setOpen(true)}
          onBlur={close}
          onChange={(e) => {
            setFailed(null);
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                return;
              }
              if (count === 0) return;
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + step + count) % count);
            } else if (e.key === 'Home' && open) {
              e.preventDefault();
              setActive(0);
            } else if (e.key === 'End' && open) {
              e.preventDefault();
              setActive(Math.max(0, count - 1));
            } else if (e.key === 'Enter') {
              if (open && count > 0) {
                e.preventDefault();
                void choose(active);
              }
            } else if (e.key === 'Escape' && open) {
              // Closing the list only: the dialog around it stays open.
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <span className="combo-chevron" aria-hidden="true">
          <Icon name="down" size={16} />
        </span>
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="combo-list">
          {matches.map((c, i) => (
            <li
              key={c.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className="combo-option"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => void choose(i)}
            >
              <span className="combo-thumb">
                {c.cover && (
                  <img src={mediaUrl({ kind: 'library', key: c.cover.key }, 160)} alt="" />
                )}
              </span>
              <span className="combo-name">{highlight(c.name, query ?? '')}</span>
              <span className="combo-count">{c.count}</span>
            </li>
          ))}
          {canCreate && (
            <li
              id={optionId(matches.length)}
              role="option"
              aria-selected={active === matches.length}
              className="combo-option combo-create"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(matches.length)}
              onClick={() => void choose(matches.length)}
            >
              <span className="combo-thumb">
                <Icon name="plus" size={16} />
              </span>
              <span className="combo-name">Create collection “{typed}”</span>
            </li>
          )}
          {count === 0 && (
            <li role="option" aria-selected={false} aria-disabled="true" className="combo-empty">
              No collection by that name
            </li>
          )}
        </ul>
      )}
      {failed && (
        <p className="notice error" role="alert" style={{ margin: 0 }}>
          {failed}
        </p>
      )}
    </div>
  );
}
