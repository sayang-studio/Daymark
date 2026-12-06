// Share and access: who can open the deck, its password, what to share (the deck or one moment,
// M15) with its link, QR code and link preview, or a moment as a countdown for other websites
// (M14), the short link, whether the deck is enabled and on the dashboard, and, while the instance
// allows it, whether anyone may find it (M30); the deck on a TV or a wall (M36); and the way to
// Print (M37). Every change saves as it is made.
import {
  canBeDiscoverable,
  DEFAULT_EMBED,
  DeckPasswordSchema,
  EMBED_SIZES,
  KIOSK_DEFAULT,
  KIOSK_INTERVALS,
  REPORT_REASONS,
  SlugSchema,
  type MemberDeck,
  type DeckAccess,
  type DeckPatch,
  type EmbedOptions,
  type EmbedSize,
  type EmbedStyle,
} from '@daymark/core';
import { useEffect, useMemo, useState } from 'react';

import { ApiError, api } from './api';
import { download, qrPng, qrSvg } from './qr';
import {
  WHOLE_DECK,
  embedSnippet,
  embedUrl,
  kioskIntervalName,
  kioskUrl,
  qrFileName,
  shareCardUrl,
  shareUrl,
  shareableMoments,
  type EmbedCode,
  type ShareTarget,
} from './share-links';
import { Dialog, Icon, Switch, announce } from './ui';

const HELD_DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const EMBED_STYLES: { value: EmbedStyle; name: string }[] = [
  { value: 'dark', name: 'Dark' },
  { value: 'light', name: 'Light' },
];
const EMBED_CODES: { value: EmbedCode; name: string }[] = [
  { value: 'iframe', name: 'Iframe' },
  { value: 'script', name: 'Script tag' },
];

/** A row of buttons that pick one of a few values. */
function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; name: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const id = `choice-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div className="field-group">
      <span className="lbl" id={id}>
        {label}
      </span>
      <div className="seg seg-tall" role="group" aria-labelledby={id}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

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

export function ShareDialog({
  deck,
  origin,
  onClose,
  onSaved,
  onPrint,
}: {
  deck: MemberDeck;
  /** Opens Print (M37) in this dialog's place. */
  onPrint?: () => void;
  /** The public origin from `/api/instance`. */
  origin: string;
  onClose: () => void;
  onSaved: (deck: MemberDeck) => void;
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
  const [target, setTarget] = useState<ShareTarget>(WHOLE_DECK);
  const [embedding, setEmbedding] = useState(false);
  const [embed, setEmbed] = useState<EmbedOptions>(DEFAULT_EMBED);
  const [code, setCode] = useState<EmbedCode>('iframe');
  const [codeCopied, setCodeCopied] = useState(false);
  const [kioskCopied, setKioskCopied] = useState(false);
  // Whether this Daymark lists decks publicly (M30); the switch shows only while it does.
  const [discovery, setDiscovery] = useState(false);
  useEffect(() => {
    api.settings().then(
      (s) => setDiscovery(s.discoverableDecks),
      () => setDiscovery(false),
    );
  }, []);
  // Opening the dialog asks for a fresh card, so a picture the browser kept doesn't show old words.
  const [opened] = useState(() => Date.now());

  const level = wantPassword ? 'password' : current.access;
  const shared = current.access !== 'private';
  const moments = shareableMoments(current, opened);
  // A moment hidden or deleted since it was picked falls back to the whole deck.
  const chosen = target.moment && moments.some((e) => e.id === target.moment) ? target : WHOLE_DECK;
  const url = shareUrl(origin, current, chosen);
  const card = `${shareCardUrl(origin, current, chosen)}?t=${String(opened)}`;
  const fileName = qrFileName(current, chosen);
  const svg = useMemo(() => (shared ? qrSvg(url) : ''), [shared, url]);
  // An embed is of one moment; the whole deck shares as a link.
  const embedMoment = embedding ? moments.find((e) => e.id === chosen.moment) : undefined;
  const embeddable = current.enabled && current.access === 'link';
  // An admin's hold after reports (M38): the owner keeps the deck, visitors don't.
  const held = current.moderation;
  const snippet = embedMoment ? embedSnippet(origin, current, embedMoment, embed, code) : '';
  const size = EMBED_SIZES[embed.size];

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

  const tvUrl = kioskUrl(origin, current);
  const kioskSeconds = current.kioskSeconds ?? KIOSK_DEFAULT;
  // The deck's own pace, kept as a choice even when it isn't one of today's.
  const paces = KIOSK_INTERVALS.some((s) => s === kioskSeconds)
    ? [...KIOSK_INTERVALS]
    : [...KIOSK_INTERVALS, kioskSeconds].sort((a, b) => a - b);
  const copyKiosk = async () => {
    try {
      await navigator.clipboard.writeText(tvUrl);
      setKioskCopied(true);
      announce('Kiosk link copied');
      window.setTimeout(() => setKioskCopied(false), 2000);
    } catch {
      setErrors((e) => ({ ...e, kiosk: 'Couldn’t copy. Select the link and copy it yourself.' }));
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCodeCopied(true);
      announce('Code copied');
      window.setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      setErrors((e) => ({ ...e, code: 'Couldn’t copy. Select the code and copy it yourself.' }));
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
              <label className="lbl" htmlFor="share-what">
                What to share
              </label>
              <select
                className="field"
                id="share-what"
                value={chosen.moment ?? ''}
                onChange={(e) => setTarget({ moment: e.target.value || null, alone: chosen.alone })}
              >
                <option value="">The whole deck</option>
                {moments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.headline}
                  </option>
                ))}
              </select>
              {chosen.moment && (
                <Choice
                  label="Share as"
                  options={[
                    { value: 'link', name: 'Link' },
                    { value: 'embed', name: 'Embed on a website' },
                  ]}
                  value={embedding ? 'embed' : 'link'}
                  onChange={(v) => setEmbedding(v === 'embed')}
                />
              )}
              {chosen.moment && !embedMoment && (
                <div className="toggle-row">
                  <div>
                    <span className="lbl">Only this moment</span>
                    <span className="hint">
                      {chosen.alone
                        ? 'The link shows this moment by itself.'
                        : 'The deck opens on this moment, the rest one swipe away.'}
                    </span>
                  </div>
                  <Switch
                    on={chosen.alone}
                    label="Only this moment"
                    onChange={(alone) => setTarget({ ...chosen, alone })}
                  />
                </div>
              )}
            </div>

            {embedMoment ? (
              <>
                <Choice
                  label="Size"
                  options={(Object.keys(EMBED_SIZES) as EmbedSize[]).map((id) => ({
                    value: id,
                    name: EMBED_SIZES[id].name,
                  }))}
                  value={embed.size}
                  onChange={(s) => setEmbed((e) => ({ ...e, size: s }))}
                />
                <Choice
                  label="Style"
                  options={EMBED_STYLES}
                  value={embed.style}
                  onChange={(s) => setEmbed((e) => ({ ...e, style: s }))}
                />
                <Choice label="Code" options={EMBED_CODES} value={code} onChange={setCode} />
                <div className="field-group">
                  <label className="lbl" htmlFor="embed-code">
                    Code to paste into your website
                  </label>
                  <textarea
                    className="field embed-code"
                    id="embed-code"
                    readOnly
                    rows={code === 'script' ? 4 : 3}
                    value={snippet}
                    onFocus={(e) => e.target.select()}
                  />
                  <div className="actions">
                    <button type="button" className="btn btn-quiet" onClick={() => void copyCode()}>
                      <Icon name={codeCopied ? 'check' : 'copy'} />
                      {codeCopied ? 'Copied' : 'Copy code'}
                    </button>
                  </div>
                  {err('code')}
                  {!embeddable && (
                    <span className="hint">
                      Only an enabled deck shared by link shows its countdown on other websites.
                      Until then they show a quiet “not available” card, as below.
                    </span>
                  )}
                </div>
                <figure className="share-embed">
                  <iframe
                    // Changing who can open the deck shows at once, not after the cache's minutes.
                    key={`${current.access}-${String(current.enabled)}`}
                    src={`${embedUrl(origin, current, embedMoment.id, embed)}&t=${String(opened)}-${current.access}-${String(current.enabled)}`}
                    title={`Preview of the embedded countdown to ${embedMoment.headline}`}
                    style={{
                      maxWidth: size.width,
                      aspectRatio: `${String(size.width)} / ${String(size.height)}`,
                      minHeight: Math.min(size.height, 96),
                    }}
                  />
                  <figcaption className="hint">
                    How the countdown looks on another website.
                  </figcaption>
                </figure>
              </>
            ) : (
              <>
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
                    <span className="hint">
                      Only you can open this link until you share the deck.
                    </span>
                  )}
                </div>

                {shared && (
                  <figure className="share-card">
                    <img
                      src={card}
                      width={1200}
                      height={630}
                      alt={
                        current.access === 'password'
                          ? 'Link preview: a neutral card that says the deck is private'
                          : 'Link preview: the photograph, title and days left'
                      }
                    />
                    <figcaption className="hint">
                      {current.access === 'password'
                        ? 'How the link looks in messages. Password decks show no photograph or title.'
                        : 'How the link looks in messages and on social media.'}
                    </figcaption>
                  </figure>
                )}
              </>
            )}

            {!chosen.moment && (
              <section className="field-group share-kiosk" aria-labelledby="kiosk-title">
                <div className="share-kiosk-head">
                  <Icon name="tv" />
                  <div>
                    <h3 className="lbl" id="kiosk-title">
                      On a TV or a wall
                    </h3>
                    <span className="hint">
                      Full screen, no buttons, and it moves to the next moment by itself. Open it in
                      a TV’s browser or on a tablet, or cast the tab.
                    </span>
                  </div>
                </div>
                <label className="lbl" htmlFor="kiosk-link">
                  Kiosk link
                </label>
                <div className="url-row">
                  <input
                    className="field"
                    id="kiosk-link"
                    readOnly
                    value={tvUrl}
                    onFocus={(e) => e.target.select()}
                  />
                  <button type="button" className="btn btn-quiet" onClick={() => void copyKiosk()}>
                    <Icon name={kioskCopied ? 'check' : 'copy'} />
                    {kioskCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                {err('kiosk')}
                <div className="toggle-row">
                  <label className="lbl" htmlFor="kiosk-every">
                    Next moment every
                  </label>
                  <select
                    className="field kiosk-every"
                    id="kiosk-every"
                    value={kioskSeconds}
                    disabled={busy}
                    onChange={(e) =>
                      void save({ kioskSeconds: Number(e.target.value) }, 'kioskSeconds')
                    }
                  >
                    {paces.map((s) => (
                      <option key={s} value={s}>
                        {kioskIntervalName(s)}
                      </option>
                    ))}
                  </select>
                </div>
                {err('kioskSeconds')}
                <span className="hint">
                  {current.access === 'link'
                    ? 'Anyone with this link sees the deck. It keeps counting offline.'
                    : current.access === 'password'
                      ? 'The screen asks for the password once, then remembers it.'
                      : 'Only shows where a member of this deck is signed in.'}
                </span>
              </section>
            )}

            {onPrint && !chosen.moment && (
              <section className="field-group share-kiosk" aria-labelledby="print-title">
                <div className="share-kiosk-head">
                  <Icon name="print" />
                  <div>
                    <h3 className="lbl" id="print-title">
                      Print it
                    </h3>
                    <span className="hint">
                      A poster for the fridge, place cards for the table, or an advent calendar’s
                      doors: a PDF to print at home.
                    </span>
                  </div>
                </div>
                <div>
                  <button type="button" className="btn btn-quiet" onClick={onPrint}>
                    Print…
                  </button>
                </div>
              </section>
            )}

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
            {held && (
              <p className="notice lock" role="note">
                An admin{' '}
                {held.action === 'disabled'
                  ? 'disabled this deck for visitors'
                  : 'took this deck out of search results'}{' '}
                on {HELD_DAY.format(new Date(held.at))}
                {held.reasons.length > 0 &&
                  ` after reports of: ${held.reasons.map((r) => REPORT_REASONS[r]).join(', ')}`}
                . You and its members still see and edit it. Ask an admin to show it again.
              </p>
            )}
            <div className="toggle-row">
              <div>
                <span className="lbl">Deck enabled</span>
                <span className="hint">
                  {held?.action === 'disabled'
                    ? 'Held by an admin.'
                    : 'When off, the link shows a quiet “not available” page.'}
                </span>
              </div>
              <Switch
                on={current.enabled}
                label="Deck enabled"
                disabled={held?.action === 'disabled'}
                onChange={(on) => void save({ enabled: on }, 'switches')}
              />
            </div>
            {err('switches')}
            {discovery && (
              <div className="field-group share-discover">
                <div className="toggle-row">
                  <div>
                    <span className="lbl">Let search engines find this deck</span>
                    <span className="hint">
                      {held
                        ? 'Held by an admin.'
                        : canBeDiscoverable(current)
                          ? 'Its page may show in search results, and it is in the sitemap.'
                          : 'Only an enabled deck anyone with the link can open, without a password, can be found by search engines.'}
                    </span>
                  </div>
                  <Switch
                    on={!!current.discoverable && canBeDiscoverable(current)}
                    label="Let search engines find this deck"
                    disabled={busy || !!held || !canBeDiscoverable(current)}
                    onChange={(on) => void save({ discoverable: on }, 'discover')}
                  />
                </div>
                {err('discover')}
              </div>
            )}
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
                  {chosen.moment ? 'Scan to open this moment' : 'Scan to open the deck'}
                </span>
                <div className="actions" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() =>
                      void qrPng(url).then((png) => download(png, `${fileName}-qr.png`))
                    }
                  >
                    Download PNG
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() =>
                      download(new Blob([svg], { type: 'image/svg+xml' }), `${fileName}-qr.svg`)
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
