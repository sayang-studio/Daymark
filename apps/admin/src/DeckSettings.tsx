// Deck settings: name, words, who can open it and its short link, visibility.
import { DeckPatchSchema, type Deck, type DeckAccess } from '@daymark/core';
import { useState, type FormEvent } from 'react';

import { ApiError, api } from './api';
import { Dialog, Switch } from './ui';

const ACCESS: { value: DeckAccess; label: string; help: string }[] = [
  { value: 'private', label: 'Only me', help: 'Nobody else can open it.' },
  { value: 'link', label: 'Anyone with the link', help: 'Whoever has the address can open it.' },
  {
    value: 'password',
    label: 'Link and password',
    help: 'Visitors also need a password. Coming with sharing.',
  },
];

export function DeckSettings({
  deck,
  onClose,
  onSaved,
  onDelete,
}: {
  deck: Deck;
  onClose: () => void;
  onSaved: (deck: Deck) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(deck.name);
  const [description, setDescription] = useState(deck.description ?? '');
  const [access, setAccess] = useState<DeckAccess>(deck.access);
  const [slug, setSlug] = useState(deck.slug ?? '');
  const [enabled, setEnabled] = useState(deck.enabled);
  const [shown, setShown] = useState(deck.showOnDashboard);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const patch = {
      name: name.trim(),
      description: description.trim() || null,
      access,
      slug: slug.trim() || null,
      enabled,
      showOnDashboard: shown,
    };
    const parsed = DeckPatchSchema.safeParse(patch);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    try {
      onSaved(await api.updateDeck(deck.id, parsed.data));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'slug-taken') {
        setErrors({ slug: 'Another deck uses this short link.' });
      } else {
        setErrors({ form: err instanceof Error ? err.message : 'Couldn’t save.' });
      }
      setBusy(false);
    }
  };

  const field = (key: string) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${key}-error` } : {};
  const error = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <Dialog label="Deck settings" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <h2>Deck settings</h2>
        <div className="field-group">
          <label className="lbl" htmlFor="deck-name">
            Name
          </label>
          <input
            className="field"
            id="deck-name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            {...field('name')}
          />
          {error('name')}
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="deck-description">
            Description <span className="hint">(optional, shown in link previews)</span>
          </label>
          <textarea
            className="field"
            id="deck-description"
            value={description}
            maxLength={500}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <fieldset className="radios">
          <legend>Who can open it</legend>
          {ACCESS.map((a) => (
            <label className="radio" key={a.value}>
              <input
                type="radio"
                name="access"
                value={a.value}
                checked={access === a.value}
                disabled={a.value === 'password' && deck.access !== 'password'}
                onChange={() => setAccess(a.value)}
              />
              <span>
                {a.label}
                <small>{a.help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="field-group">
          <label className="lbl" htmlFor="deck-slug">
            Short link <span className="hint">(optional)</span>
          </label>
          <div className="prefixed">
            <span aria-hidden="true">{location.host}/d/</span>
            <input
              className="field"
              id="deck-slug"
              value={slug}
              placeholder="winter"
              maxLength={48}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              {...field('slug')}
            />
          </div>
          {error('slug')}
        </div>
        <div className="toggle-row">
          <div>
            <span className="lbl">Enabled</span>
            <span className="hint">Switched off, visitors can’t open it; you still can.</span>
          </div>
          <Switch on={enabled} label="Enabled" onChange={setEnabled} />
        </div>
        <div className="toggle-row">
          <div>
            <span className="lbl">Show on my dashboard</span>
            <span className="hint">
              Only tidies your dashboard; who can open it stays the same.
            </span>
          </div>
          <Switch on={shown} label="Show on my dashboard" onChange={setShown} />
        </div>
        {error('form')}
        <div className="dialog-actions" style={{ justifyContent: 'space-between' }}>
          {confirmDelete ? (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Delete for good
            </button>
          ) : (
            <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
              Delete deck
            </button>
          )}
          <div className="actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Save
            </button>
          </div>
        </div>
        {confirmDelete && (
          <p className="hint" role="alert" style={{ margin: 0 }}>
            Deleting removes the deck and all its moments. This can’t be undone.
          </p>
        )}
      </form>
    </Dialog>
  );
}
