// Share and access: who can open the deck, its password, link, short link and QR code, and
// whether it is enabled and on the dashboard. Every change saves as it is made.
import {
  DeckPasswordSchema,
  SlugSchema,
  type Deck,
  type DeckAccess,
  type DeckPatch,
} from '@daymark/core';
import { useMemo, useState } from 'react';

import { ApiError, api } from './api';
import { download, qrPng, qrSvg } from './qr';
import { Dialog, Icon, Switch, announce } from './ui';

const LEVELS: { value: DeckAccess; title: string; desc: string }[] = [
  {
    value: 'private',
    title: 'Only me',
    desc: 'No public link. You can still present it while signed in.',
  },
  {
    value: 'link',
    title: 'Anyone with the link',
    desc: 'Good for family chats and printed cards.',
  },
  {
    value: 'password',
    title: 'Anyone with the link and password',
    desc: 'Visitors see a quiet gate before the deck opens.',
  },
];

/** A deck's public address on the configured origin: its short link when it has one. */
export const deckUrl = (origin: string, deck: Deck) => `${origin}/d/${deck.slug ?? deck.id}`;

const fileName = (deck: Deck) =>
  (deck.slug ?? deck.name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'deck';

export function ShareDialog({
  deck,
  origin,
  onClose,
  onSaved,
}: {
  deck: Deck;
  /** The public origin from `/api/instance`. */
  origin: string;
  onClose: () => void;
  onSaved: (deck: Deck) => void;
}) {
  const [current, setCurrent] = useState(deck);
  const [wantPassword, setWantPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [slug, setSlug] = useState(deck.slug ?? '');
  const [shortOn, setShortOn] = useState(deck.slug !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const level = wantPassword ? 'password' : current.access;
  const shared = current.access !== 'private';
  const url = deckUrl(origin, current);
  const svg = useMemo(() => (shared ? qrSvg(url) : ''), [shared, url]);

  const save = async (patch: DeckPatch, field: string) => {
    setBusy(true);
    setErrors((e) => ({ ...e, [field]: '' }));
    try {
      const next = await api.updateDeck(current.id, patch);
      setCurrent(next);
      onSaved(next);
      return true;
    } catch (err) {
      const message =
        err instanceof ApiError && err.code === 'slug-taken'
          ? 'Another deck uses this short link.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t save.';
      setErrors((e) => ({ ...e, [field]: message }));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const choose = (value: DeckAccess) => {
    if (busy) return;
    if (value === 'password' && !current.hasPassword) {
      setWantPassword(true);
      return;
    }
    setWantPassword(false);
    void save({ access: value }, 'access').then((ok) => ok && announce('Access changed'));
  };

  const savePassword = async () => {
    const parsed = DeckPasswordSchema.safeParse(password);
    if (!parsed.success) {
      setErrors((e) => ({ ...e, password: parsed.error.issues[0]?.message ?? 'Not valid' }));
      return;
    }
    if (await save({ access: 'password', password: parsed.data }, 'password')) {
      setPassword('');
      setWantPassword(false);
      announce('Password saved');
    }
  };

  const saveSlug = async (on: boolean, value: string) => {
    if (!on) {
      if (current.slug !== null) await save({ slug: null }, 'slug');
      return;
    }
    const next = value.trim();
    if (next === (current.slug ?? '')) return;
    if (!next) return;
    const parsed = SlugSchema.safeParse(next);
    if (!parsed.success) {
      setErrors((e) => ({ ...e, slug: parsed.error.issues[0]?.message ?? 'Not valid' }));
      return;
    }
    await save({ slug: parsed.data }, 'slug');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      announce('Link copied');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrors((e) => ({ ...e, link: 'Couldn’t copy. Select the link and copy it yourself.' }));
    }
  };

  const err = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${key}-error`} role="alert">
        {errors[key]}
      </p>
    ) : null;
  const invalid = (key: string) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${key}-error` } : {};

  return (
    <Dialog label="Share and access" onClose={onClose} wide>
      <div className="dialog-body">
        <div className="dialog-head">
          <div className="field-group" style={{ gap: 2 }}>
            <h2>Share and access</h2>
            <span className="muted">{current.name}</span>
          </div>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="share">
          <div className="share-main">
            <fieldset className="radios">
              <legend>Who can open this deck</legend>
              {LEVELS.map((l) => (
                <label className="radio" key={l.value}>
                  <input
                    type="radio"
                    name="access"
                    value={l.value}
                    checked={level === l.value}
                    onChange={() => choose(l.value)}
                  />
                  <span>
                    {l.title}
                    <small>{l.desc}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {err('access')}

            {level === 'password' && (
              <div className="field-group">
                <label className="lbl" htmlFor="deck-password">
                  {current.hasPassword ? 'Change the password' : 'Deck password'}
                </label>
                <div className="url-row">
                  <input
                    className="field"
                    id="deck-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={128}
                    placeholder={current.hasPassword ? 'A new password' : 'At least 6 characters'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void savePassword();
                    }}
                    {...invalid('password')}
                  />
                  <button
                    type="button"
                    className="btn btn-quiet"
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((s) => !s)}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !password}
                    onClick={() => void savePassword()}
                  >
                    {current.hasPassword ? 'Change' : 'Set password'}
                  </button>
                </div>
                {err('password')}
                <span className="hint">
                  You never need it yourself: signed in, you always get straight in.
                </span>
              </div>
            )}

            <div className="field-group">
              <label className="lbl" htmlFor="deck-link">
                Link
              </label>
              <div className="url-row">
                <input
                  className="field"
                  id="deck-link"
                  readOnly
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
                <button type="button" className="btn btn-quiet" onClick={() => void copy()}>
                  <Icon name={copied ? 'check' : 'copy'} />
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
              {err('link')}
              {!shared && (
                <span className="hint">Only you can open this link until you share the deck.</span>
              )}
            </div>

            <div className="field-group">
              <div className="toggle-row">
                <div>
                  <span className="lbl">Short link</span>
                  <span className="hint">Use a readable name instead of the long id.</span>
                </div>
                <Switch
                  on={shortOn}
                  label="Short link"
                  onChange={(on) => {
                    setShortOn(on);
                    if (!on) void saveSlug(false, '');
                  }}
                />
              </div>
              {!shortOn && err('slug')}
              {shortOn && (
                <>
                  <div className="prefixed">
                    <span aria-hidden="true">{new URL(origin).host}/d/</span>
                    <input
                      className="field"
                      id="deck-slug"
                      aria-label="Short name"
                      value={slug}
                      placeholder="winter"
                      maxLength={48}
                      onChange={(e) => setSlug(e.target.value.toLowerCase())}
                      onBlur={() => void saveSlug(true, slug)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveSlug(true, slug);
                      }}
                      {...invalid('slug')}
                    />
                  </div>
                  {err('slug')}
                </>
              )}
            </div>

            <div className="toggle-row">
              <div>
                <span className="lbl">Show on my dashboard</span>
                <span className="hint">Hiding it only tidies your list. Nothing is deleted.</span>
              </div>
              <Switch
                on={current.showOnDashboard}
                label="Show on my dashboard"
                onChange={(on) => void save({ showOnDashboard: on }, 'switches')}
              />
            </div>
            <div className="toggle-row">
              <div>
                <span className="lbl">Deck enabled</span>
                <span className="hint">When off, the link shows a quiet “not available” page.</span>
              </div>
              <Switch
                on={current.enabled}
                label="Deck enabled"
                onChange={(on) => void save({ enabled: on }, 'switches')}
              />
            </div>
            {err('switches')}
          </div>

          <aside className="share-qr" aria-label="QR code">
            {shared ? (
              <>
                <div
                  className="qr"
                  role="img"
                  aria-label={`QR code for ${url}`}
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
                <span className="hint" style={{ textAlign: 'center' }}>
                  Scan to open the deck
                </span>
                <div className="actions" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() =>
                      void qrPng(url).then((png) => download(png, `${fileName(current)}-qr.png`))
                    }
                  >
                    Download PNG
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() =>
                      download(
                        new Blob([svg], { type: 'image/svg+xml' }),
                        `${fileName(current)}-qr.svg`,
                      )
                    }
                  >
                    SVG
                  </button>
                </div>
              </>
            ) : (
              <p className="hint" style={{ textAlign: 'center' }}>
                Turn on a link to get a QR code you can print or put on a card.
              </p>
            )}
          </aside>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}
