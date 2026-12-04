// Deck settings: its name and words, and deleting it. Sharing lives in the share dialog.
import { DeckPatchSchema, type Deck } from '@daymark/core';
import { useState, type FormEvent } from 'react';

import { ApiError, api } from './api';
import { Dialog } from './ui';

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
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const patch = {
      name: name.trim(),
      description: description.trim() || null,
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
      setErrors({ form: err instanceof ApiError ? err.message : 'Couldn’t save.' });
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
