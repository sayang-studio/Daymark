// Deck settings: its name and words, its webhook (M29), and deleting it; the last two for owners
// only (M23). Sharing lives in the share dialog.
import {
  COUNTDOWN_LAYOUTS,
  DeckPatchSchema,
  type CountdownLayout,
  type MemberDeck,
  type ThemeId,
} from '@daymark/core';
import { useState, type FormEvent } from 'react';

import { ApiError, api } from './api';
import { ThemePicker, withTheme, type ThemeChoice } from './ThemePicker';
import { Dialog } from './ui';
import { ViewsChart } from './ViewsChart';
import { WebhookSection } from './WebhookSection';

export function DeckSettings({
  deck,
  instanceLayout,
  instanceTheme = 'classic',
  onClose,
  onSaved,
  onDelete,
}: {
  deck: MemberDeck;
  /** The countdown layout this Daymark gives decks that choose none, when known here. */
  instanceLayout?: CountdownLayout;
  /** The theme this Daymark gives decks that choose none. */
  instanceTheme?: ThemeId;
  onClose: () => void;
  onSaved: (deck: MemberDeck) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(deck.name);
  const [description, setDescription] = useState(deck.description ?? '');
  const [layout, setLayout] = useState<CountdownLayout | 'inherit'>(
    deck.theme.countdown ?? 'inherit',
  );
  const [preset, setPreset] = useState<ThemeChoice>(deck.theme.preset ?? 'inherit');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const owner = deck.membership.role === 'owner';
  // Only the person who made a deck deletes it (M23); other owners may leave it instead.
  const maker = owner && deck.membership.sharedBy === null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { countdown, preset: saved, ...rest } = deck.theme;
    // Only a changed choice sends the theme, so an older tab can't undo other theme changes.
    const themeChanged = preset !== (saved ?? 'inherit');
    const changed = layout !== (countdown ?? 'inherit') || themeChanged;
    const theme = {
      ...(themeChanged
        ? withTheme(rest, preset)
        : { ...rest, ...(saved ? { preset: saved } : {}) }),
      ...(layout === 'inherit' ? {} : { countdown: layout }),
    };
    const patch = {
      name: name.trim(),
      description: description.trim() || null,
      ...(changed ? { theme } : {}),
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
        <div className="field-group">
          <label className="lbl" htmlFor="deck-countdown">
            Countdown <span className="hint">(for moments that don’t choose their own)</span>
          </label>
          <select
            className="field"
            id="deck-countdown"
            value={layout}
            onChange={(e) => setLayout(e.target.value as CountdownLayout | 'inherit')}
          >
            <option value="inherit">
              {instanceLayout
                ? `Default: ${COUNTDOWN_LAYOUTS.find((l) => l.id === instanceLayout)?.name ?? ''}`
                : 'This Daymark’s default'}
            </option>
            {COUNTDOWN_LAYOUTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <ThemePicker
            name="deck-theme"
            legend="Theme"
            hint="Colours, type and motion for every moment that doesn’t choose its own."
            value={preset}
            inherited={instanceTheme}
            inheritLabel="Default"
            compact
            onChange={setPreset}
          />
        </div>
        <section className="field-group" aria-labelledby="deck-views">
          <h3 className="lbl" id="deck-views" style={{ margin: 0 }}>
            Visits
          </h3>
          <ViewsChart deckId={deck.id} />
        </section>
        {/* The webhook is the deck's owners'; deleting is its maker's (M23). */}
        {owner && <WebhookSection deckId={deck.id} />}
        {owner && !maker && (
          <p className="hint" style={{ margin: 0 }}>
            Only {deck.membership.sharedBy?.name ?? 'the person who made this deck'} can delete it.
            You can leave it from your dashboard.
          </p>
        )}
        {error('form')}
        <div
          className="dialog-actions"
          style={{ justifyContent: maker ? 'space-between' : 'flex-end' }}
        >
          {!maker ? null : confirmDelete ? (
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
