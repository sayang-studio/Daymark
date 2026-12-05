// `/app/start`: a new owner's first deck in three steps (M18), as on the design canvas's
// “First deck · guided” artboard. The deck is made in one request, then opens in the editor.
import {
  libraryImage,
  TEMPLATES,
  type ImageInput,
  type InstanceSettings,
  type LibraryImage,
  type TemplateId,
} from '@daymark/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { api } from '../api';
import { defaultLocal, HERE, placeOf, splitLocal, ZONES } from '../deck-info';
import { firstDeck, picturesFor, stillToCome, usableLibrary } from '../first-deck';
import { mediaUrl } from '../media';
import { Link, navigate } from '../router';
import { Icon, Mark, Photo } from '../ui';

type Step = 1 | 2 | 3;
/** How many library pictures the last step offers. */
const PICTURES = 9;

export function FirstDeck() {
  const [step, setStep] = useState<Step>(1);
  const [headline, setHeadline] = useState('');
  const [idea, setIdea] = useState<TemplateId | null>(null);
  const [{ date, time }, setWhen] = useState(() => splitLocal(defaultLocal(Date.now())));
  const [timeZone, setTimeZone] = useState(HERE);
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  const [library, setLibrary] = useState<LibraryImage[]>([]);
  const [image, setImage] = useState<ImageInput | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const first = useRef(true);

  useEffect(() => {
    api.settings().then(
      (s) => {
        setSettings(s);
        if (s.imageSources.library) api.library().then(setLibrary, () => setLibrary([]));
      },
      () => setSettings(null),
    );
  }, []);

  // Each step's heading takes focus, so a screen reader hears where it is.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  const pickIdea = (id: TemplateId) => {
    const t = TEMPLATES.find((x) => x.id === id);
    const suggested = TEMPLATES.some((x) => x.idea === headline.trim());
    setIdea(id);
    // An idea fills the headline only while the owner hasn't written their own.
    if (t && (!headline.trim() || suggested)) setHeadline(t.idea);
  };

  const upload = async (chosen: File) => {
    setUploading(true);
    setError(null);
    try {
      const { source } = await api.uploadImage(chosen);
      setImage({ source });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t upload the picture.');
    } finally {
      setUploading(false);
    }
  };

  const next = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (step === 1) {
      if (!headline.trim()) {
        setError('Write what you’re looking forward to.');
        return;
      }
      setStep(2);
      return;
    }
    const input = firstDeck({ headline, date, time, timeZone, idea, image });
    if (!input) {
      setError('Choose a real date.');
      return;
    }
    if (!stillToCome(date, time, timeZone, Date.now())) {
      setError('Choose a date and time still to come.');
      return;
    }
    if (step === 2) {
      setStep(3);
      return;
    }
    setBusy(true);
    try {
      const deck = await api.createDeck(input);
      navigate(`/decks/${deck.id}?new`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t make the deck.');
      setBusy(false);
    }
  };

  const usable = settings ? usableLibrary(settings, library) : [];
  const pictures = picturesFor(usable, idea).slice(0, PICTURES);
  const uploadsOn = settings?.imageSources.uploads ?? false;
  const chosenKey = image?.source.kind === 'url' ? null : image?.source.key;
  const uploaded = image?.source.kind === 'upload' ? image : null;
  const errorId = error ? 'start-error' : undefined;

  return (
    <div className="start">
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand-static">
            <Mark />
            <span>Daymark</span>
          </span>
          <Link to="/">Skip, take me to my decks</Link>
        </div>
      </header>
      <main className="start-main">
        <form className="start-form" onSubmit={(e) => void next(e)} noValidate>
          <div className="field-group" style={{ gap: 12 }}>
            <div className="steps" aria-hidden="true">
              {[1, 2, 3].map((n) => (
                <span key={n} className={n <= step ? 'on' : ''} />
              ))}
            </div>
            <span className="eyebrow">Your first deck · step {step} of 3</span>
          </div>

          {step === 1 && (
            <>
              <h1 ref={heading} tabIndex={-1}>
                What are you looking forward to?
              </h1>
              <div className="field-group">
                <label className="lbl" htmlFor="start-headline">
                  Give it a headline
                </label>
                <input
                  className="field serif-field"
                  id="start-headline"
                  maxLength={140}
                  placeholder="A week of sun in Lisbon"
                  autoFocus
                  value={headline}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={['start-headline-hint', errorId].filter(Boolean).join(' ')}
                  onChange={(e) => setHeadline(e.target.value)}
                />
                <span className="hint" id="start-headline-hint">
                  This is what the countdown says. You can change it any time.
                </span>
              </div>
              <fieldset className="radios">
                <legend className="lbl">Or start from an idea</legend>
                <div className="ideas">
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="idea"
                      aria-pressed={idea === t.id}
                      onClick={() => pickIdea(t.id)}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </fieldset>
            </>
          )}

          {step === 2 && (
            <>
              <h1 ref={heading} tabIndex={-1}>
                When is it?
              </h1>
              <div className="cols">
                <div className="field-group">
                  <label className="lbl" htmlFor="start-date">
                    Date
                  </label>
                  <input
                    className="field"
                    id="start-date"
                    type="date"
                    required
                    value={date}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={errorId}
                    onChange={(e) => setWhen({ date: e.target.value, time })}
                  />
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="start-time">
                    Time
                  </label>
                  <input
                    className="field"
                    id="start-time"
                    type="time"
                    value={time}
                    onChange={(e) => setWhen({ date, time: e.target.value })}
                  />
                </div>
              </div>
              <div className="field-group">
                <label className="lbl" htmlFor="start-zone">
                  Time zone
                </label>
                <select
                  className="field"
                  id="start-zone"
                  value={timeZone}
                  aria-describedby="start-zone-hint"
                  onChange={(e) => setTimeZone(e.target.value)}
                >
                  {(ZONES.includes(timeZone) ? ZONES : [timeZone, ...ZONES]).map((z) => (
                    <option key={z} value={z}>
                      {z.replace(/_/g, ' ')}
                      {z === HERE ? ' (yours)' : ''}
                    </option>
                  ))}
                </select>
                <span className="hint" id="start-zone-hint">
                  The countdown reaches zero at {time || '00:00'} in {placeOf(timeZone)}, wherever
                  someone watches it.
                </span>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h1 ref={heading} tabIndex={-1}>
                Choose a picture
              </h1>
              <p className="muted" style={{ margin: 0 }}>
                {pictures.length > 0
                  ? `From the image library${idea ? ', the ones that suit it first' : ''}.${uploadsOn ? ' Or upload your own.' : ''}`
                  : uploadsOn
                    ? 'Upload a photograph of your own, or go on without one: the deck shows a soft gradient until you add one.'
                    : 'Go on without one: the deck shows a soft gradient until you add one.'}
              </p>
              {(pictures.length > 0 || uploaded) && (
                <ul className="library-grid start-pictures" aria-label="Pictures">
                  {uploaded && (
                    <li>
                      <button
                        type="button"
                        className="library-item"
                        aria-pressed="true"
                        aria-label="Your upload"
                        onClick={() => setImage(null)}
                      >
                        <Photo src={mediaUrl(uploaded.source, 640)} alt="" />
                      </button>
                    </li>
                  )}
                  {pictures.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="library-item"
                        aria-pressed={chosenKey === p.key}
                        aria-label={p.alt ?? 'Library picture'}
                        onClick={() => setImage(chosenKey === p.key ? null : libraryImage(p))}
                      >
                        <Photo src={mediaUrl({ kind: 'library', key: p.key }, 640)} alt="" />
                        {chosenKey === p.key && (
                          <span className="library-check" aria-hidden="true">
                            <Icon name="check" size={14} />
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="actions">
                {uploadsOn && (
                  <>
                    <input
                      ref={file}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      hidden
                      onChange={(e) => {
                        const chosen = e.target.files?.[0];
                        e.target.value = '';
                        if (chosen) void upload(chosen);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={uploading}
                      onClick={() => file.current?.click()}
                    >
                      <Icon name="upload" />
                      {uploading ? 'Uploading…' : 'Upload my own'}
                    </button>
                  </>
                )}
                {image && (
                  <button type="button" className="btn btn-quiet" onClick={() => setImage(null)}>
                    No picture for now
                  </button>
                )}
              </div>
            </>
          )}

          {error && (
            <p className="field-error" id="start-error" role="alert">
              {error}
            </p>
          )}
          <div className="start-foot">
            {step > 1 ? (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setError(null);
                  setStep((step - 1) as Step);
                }}
              >
                Back
              </button>
            ) : (
              <span />
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || uploading}>
              {step < 3 ? 'Next' : busy ? 'Making your deck…' : 'Make my deck'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
