// Deck settings: its name and words, its own photographs (M44), the member's own reminders (M24), what happens after a
// moment's day and archiving (M26), its webhook (M29), and deleting it; archiving, the webhook and
// deleting for owners only (M23). Sharing lives in the share dialog.
import {
  COUNTDOWN_LAYOUTS,
  DeckPatchSchema,
  MAX_DECK_IMAGES,
  canArchive,
  type AfterDay,
  type CountdownLayout,
  type GuestPhotos,
  type ImageInput,
  type InstanceSettings,
  type MemberDeck,
  type PhotoProvider,
  type ThemeId,
} from '@daymark/core';
import { useEffect, useState, type FormEvent } from 'react';

import { ApiError, api } from './api';
import { PhotoEditor, toInputs } from './PhotoEditor';
import { ThemePicker, withTheme, type ThemeChoice } from './ThemePicker';
import { Dialog, Switch } from './ui';
import { ViewsChart } from './ViewsChart';
import { RemindersSection } from './RemindersSection';
import { WebhookSection } from './WebhookSection';

export function DeckSettings({
  deck,
  instanceLayout,
  instanceTheme = 'classic',
  guestBooks = false,
  guestPhotos: photosAllowed = false,
  settings: given,
  photoProviders = [],
  videoOn = false,
  onClose,
  onSaved,
  onDelete,
}: {
  deck: MemberDeck;
  /** The countdown layout this Daymark gives decks that choose none, when known here. */
  instanceLayout?: CountdownLayout;
  /** The theme this Daymark gives decks that choose none. */
  instanceTheme?: ThemeId;
  /** Whether this Daymark lets owners open guest books (M32). */
  guestBooks?: boolean;
  /** Whether this Daymark lets owners take photos from guests (M33). */
  guestPhotos?: boolean;
  /** This Daymark's settings, for where photographs may come from; loaded here when left out. */
  settings?: InstanceSettings | null;
  /** Where photographs can be searched (M29). */
  photoProviders?: readonly PhotoProvider[];
  /** Whether the server prepares videos (M27). */
  videoOn?: boolean;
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
  const [afterDay, setAfterDay] = useState<AfterDay>(deck.afterDay ?? 'keep');
  const [keepLink, setKeepLink] = useState(true);
  const [guestBook, setGuestBook] = useState(deck.guestBook ?? { on: false, autoApprove: false });
  const [guestPhotos, setGuestPhotos] = useState<GuestPhotos>(
    deck.guestPhotos ?? { on: false, moments: null },
  );
  // The deck's own photographs (M44), saved with the rest of the form.
  const [photos, setPhotos] = useState<ImageInput[]>(() => toInputs(deck.images ?? []));
  const [settings, setSettings] = useState<InstanceSettings | null>(given ?? null);
  useEffect(() => {
    if (given) return;
    let live = true;
    api.settings().then(
      (s) => live && setSettings(s),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [given]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const owner = deck.membership.role === 'owner';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // A form inside a photograph's dialogs (search) bubbles its submit through React to here.
    if (e.target !== e.currentTarget) return;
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
    const photosChanged = JSON.stringify(photos) !== JSON.stringify(toInputs(deck.images ?? []));
    const patch = {
      // With its version (M45), so photographs added meanwhile (say by an assistant) aren't dropped.
      ...(photosChanged
        ? { images: photos, ...(deck.version === undefined ? {} : { version: deck.version }) }
        : {}),
      name: name.trim(),
      description: description.trim() || null,
      ...(changed ? { theme } : {}),
      ...(afterDay !== (deck.afterDay ?? 'keep') ? { afterDay } : {}),
      ...(guestBook.on !== (deck.guestBook?.on ?? false) ||
      guestBook.autoApprove !== (deck.guestBook?.autoApprove ?? false)
        ? { guestBook }
        : {}),
      ...(JSON.stringify(guestPhotos) !==
      JSON.stringify(deck.guestPhotos ?? { on: false, moments: null })
        ? { guestPhotos }
        : {}),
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
      const stale = err instanceof ApiError && err.code === 'stale';
      setErrors({
        form: stale
          ? 'Someone else changed this deck meanwhile. Close Deck settings and open it again to see their changes.'
          : err instanceof ApiError
            ? err.message
            : 'Couldn’t save.',
      });
      setBusy(false);
    }
  };

  // Archiving (M26) saves at once, apart from the form, like deleting.
  const archive = async (value: { link: boolean } | null) => {
    setBusy(true);
    try {
      onSaved(await api.updateDeck(deck.id, { archive: value }));
    } catch (err) {
      setErrors({ form: err instanceof ApiError ? err.message : 'Couldn’t archive the deck.' });
      setBusy(false);
    }
  };
  const archivable = canArchive(deck, Date.now());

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
        <section className="field-group" aria-labelledby="deck-photos">
          <h3 className="lbl" id="deck-photos" style={{ margin: 0 }}>
            Photographs
          </h3>
          <p className="hint" style={{ margin: 0 }}>
            One slideshow behind every moment without photographs of its own. It keeps running as
            visitors move between moments; a moment’s own photographs cover it while that moment
            shows. Drag to reorder.
          </p>
          {settings ? (
            <PhotoEditor
              images={photos.map((p, i) => ({ ...p, id: `deck-photo-${String(i)}` }))}
              settings={settings}
              photoProviders={photoProviders}
              videoOn={videoOn}
              idPrefix="deck-"
              empty="None yet: moments without photographs of their own show a warm gradient."
              listError={errors.images}
              room={{
                max: MAX_DECK_IMAGES,
                holds: `A deck holds at most ${String(MAX_DECK_IMAGES)} photographs of its own`,
              }}
              onChange={setPhotos}
              onAdd={(added) => {
                setPhotos((list) => {
                  const next = [...list, ...added];
                  if (next.length > MAX_DECK_IMAGES) {
                    setErrors((e) => ({
                      ...e,
                      images: `A deck holds at most ${String(MAX_DECK_IMAGES)} photographs of its own.`,
                    }));
                  }
                  return next.slice(0, MAX_DECK_IMAGES);
                });
              }}
            />
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              Loading…
            </p>
          )}
        </section>
        <fieldset className="after-day">
          <legend className="lbl">After the day</legend>
          <p className="hint" style={{ margin: 0 }}>
            What visitors see once a moment’s day is over.
          </p>
          {AFTER_DAY.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                name="after-day"
                value={option.id}
                checked={afterDay === option.id}
                onChange={() => setAfterDay(option.id)}
              />
              <span>
                {option.name}
                <span className="hint" style={{ display: 'block' }}>
                  {option.hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {/* The guest book (M32) is the owners' to open, while this Daymark allows it. */}
        {owner && (guestBooks || deck.guestBook?.on) && (
          <section className="field-group" aria-labelledby="deck-guestbook">
            <h3 className="lbl" id="deck-guestbook" style={{ margin: 0 }}>
              Guest book
            </h3>
            <div className="setting">
              <div>
                <span className="setting-title">Guest book</span>
                <span className="hint">
                  People signed in here react to a moment and leave a short greeting. Off: the guest
                  book is closed to them; nothing is deleted.
                </span>
              </div>
              <Switch
                on={guestBook.on}
                label="Guest book"
                disabled={!guestBooks && !guestBook.on}
                onChange={(on) => setGuestBook({ ...guestBook, on })}
              />
            </div>
            <div className="setting">
              <div>
                <span className="setting-title">Show greetings at once</span>
                <span className="hint">
                  Off: you or an editor approve each greeting in the editor before it shows.
                </span>
              </div>
              <Switch
                on={guestBook.autoApprove}
                label="Show greetings at once"
                onChange={(autoApprove) => setGuestBook({ ...guestBook, autoApprove })}
              />
            </div>
          </section>
        )}
        {/* Photos from guests (M33): the owners' to ask for, while this Daymark allows it. */}
        {owner && (photosAllowed || deck.guestPhotos?.on) && (
          <section className="field-group" aria-labelledby="deck-guest-photos">
            <h3 className="lbl" id="deck-guest-photos" style={{ margin: 0 }}>
              Photos from guests
            </h3>
            <div className="setting">
              <div>
                <span className="setting-title">Guests may add photos</span>
                <span className="hint">
                  People signed in here add photos to a moment; you or an editor approve each in the
                  editor before it shows. They count against your storage.
                </span>
              </div>
              <Switch
                on={guestPhotos.on}
                label="Guests may add photos"
                disabled={!photosAllowed && !guestPhotos.on}
                onChange={(on) => setGuestPhotos({ ...guestPhotos, on })}
              />
            </div>
            {guestPhotos.on && deck.events.length > 0 && (
              <fieldset className="field-group" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="hint">For</legend>
                <label className="radio">
                  <input
                    type="radio"
                    name="guest-photo-moments"
                    checked={guestPhotos.moments === null}
                    onChange={() => setGuestPhotos({ ...guestPhotos, moments: null })}
                  />
                  <span>Every moment</span>
                </label>
                <label className="radio">
                  <input
                    type="radio"
                    name="guest-photo-moments"
                    checked={guestPhotos.moments !== null}
                    onChange={() => setGuestPhotos({ ...guestPhotos, moments: [] })}
                  />
                  <span>Only these moments</span>
                </label>
                {guestPhotos.moments !== null && (
                  <ul className="guest-photo-moments">
                    {deck.events.map((event) => {
                      const chosen = guestPhotos.moments ?? [];
                      return (
                        <li key={event.id}>
                          <label className="check">
                            <input
                              type="checkbox"
                              checked={chosen.includes(event.id)}
                              onChange={(e) =>
                                setGuestPhotos({
                                  ...guestPhotos,
                                  moments: e.target.checked
                                    ? [...chosen, event.id]
                                    : chosen.filter((id) => id !== event.id),
                                })
                              }
                            />
                            <span>{event.headline}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </fieldset>
            )}
          </section>
        )}
        {owner && (
          <section className="field-group" aria-labelledby="deck-archive">
            <h3 className="lbl" id="deck-archive" style={{ margin: 0 }}>
              Archive
            </h3>
            {deck.archived ? (
              <>
                <p className="hint" style={{ margin: 0 }}>
                  This deck is in the Archive.{' '}
                  {deck.archived.link
                    ? 'Its link still opens it.'
                    : 'Its link is closed to visitors.'}
                </p>
                <div>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy}
                    onClick={() => void archive(null)}
                  >
                    Bring it back
                  </button>
                </div>
              </>
            ) : archivable ? (
              <>
                <p className="hint" style={{ margin: 0 }}>
                  Every moment in this deck has arrived. Archiving moves it off your decks into the
                  Archive, for everyone who shares it.
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={keepLink}
                    onChange={(e) => setKeepLink(e.target.checked)}
                  />
                  Keep its link working
                </label>
                <div>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy}
                    onClick={() => void archive({ link: keepLink })}
                  >
                    Archive this deck
                  </button>
                </div>
              </>
            ) : (
              <p className="hint" style={{ margin: 0 }}>
                Once every moment has arrived, you can archive this deck.
              </p>
            )}
          </section>
        )}
        <section className="field-group" aria-labelledby="deck-views">
          <h3 className="lbl" id="deck-views" style={{ margin: 0 }}>
            Visits
          </h3>
          <ViewsChart deckId={deck.id} />
        </section>
        <RemindersSection deckId={deck.id} />
        {/* Webhooks and deleting are the deck's owners' (M23). */}
        {owner && <WebhookSection deckId={deck.id} />}
        {error('form')}
        <div
          className="dialog-actions"
          style={{ justifyContent: owner ? 'space-between' : 'flex-end' }}
        >
          {!owner ? null : confirmDelete ? (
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

const AFTER_DAY: { id: AfterDay; name: string; hint: string }[] = [
  { id: 'keep', name: 'Keep at the end', hint: 'As it arrived, after the upcoming moments.' },
  { id: 'hide', name: 'Hide', hint: 'Visitors see only what is still to come.' },
  {
    id: 'memories',
    name: 'Show as memories',
    hint: '“40 days ago”, with any note and photos from the day, after the upcoming moments.',
  },
];
