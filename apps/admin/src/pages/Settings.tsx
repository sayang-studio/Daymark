import {
  COUNTDOWN_LAYOUTS,
  resolveTheme,
  type CountdownLayout,
  type GalleryDeckSummary,
  type InstanceSettings,
  type SettingsPatch,
} from '@daymark/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api, type Instance, type Me, type UpdateStatus } from '../api';
import { ThemePicker, withTheme } from '../ThemePicker';
import { Switch, announce } from '../ui';
import { TopBar } from './Dashboard';
import { People } from './People';

const HEADLINES = [
  ['serif-italic', 'Display italic'],
  ['serif', 'Display'],
  ['sans', 'Sans'],
] as const;

function Setting({
  title,
  hint,
  children,
}: {
  title: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="setting">
      <div>
        <span className="setting-title">{title}</span>
        <span className="hint">{hint}</span>
      </div>
      {children}
    </div>
  );
}

/** The update notice (M22): off until an admin turns it on, as it asks GitHub once a day. */
function Updates({ on, onChange }: { on: boolean; onChange: (on: boolean) => Promise<void> }) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const load = () => api.updateStatus().then(setStatus, () => setStatus(null));
  useEffect(() => {
    void load();
  }, []);
  const running = status?.current ?? null;
  let line: ReactNode = null;
  if (on && status?.enabled) {
    if (status.newer && status.latest) {
      line = (
        <p className="notice" role="status">
          Daymark {status.latest} is out; this one runs {running}.{' '}
          {status.url && (
            <a href={status.url} target="_blank" rel="noopener">
              See the releases
            </a>
          )}
        </p>
      );
    } else if (status.error && !status.latest) {
      line = (
        <p className="hint" style={{ margin: 0 }}>
          Couldn’t reach GitHub just now: {status.error}.
        </p>
      );
    } else if (status.latest) {
      line = (
        <p className="hint" style={{ margin: 0 }}>
          {running
            ? `Up to date: ${running} is the newest release.`
            : `The newest release is ${status.latest}; this Daymark is built from source.`}
        </p>
      );
    }
  }
  return (
    <section className="panel form-panel" aria-labelledby="updates">
      <h2 id="updates">Updates</h2>
      <Setting
        title="Tell me about new versions"
        hint="Once a day at most, Daymark asks GitHub for its newest release. Nothing about this Daymark is sent."
      >
        <Switch
          on={on}
          label="Tell me about new versions"
          // Asked again once the server has the new setting, not before.
          onChange={(next) => void onChange(next).then(load)}
        />
      </Setting>
      {line}
      {status && (
        <p className="hint" style={{ margin: 0 }}>
          {running ? `This Daymark runs ${running}.` : 'This Daymark is built from source.'}
        </p>
      )}
    </section>
  );
}

/**
 * The decks owners made discoverable (M30), for admins to take one out of the gallery or put it
 * back. Shown while discoverable decks are allowed.
 */
function Gallery() {
  const [decks, setDecks] = useState<GalleryDeckSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api.gallery().then(setDecks, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Couldn’t load the gallery.');
    });
  useEffect(() => {
    void load();
  }, []);
  const toggle = async (deck: GalleryDeckSummary) => {
    setError(null);
    try {
      await api.hideFromGallery(deck.id, !deck.hidden);
      announce(deck.hidden ? `${deck.name} is back in the gallery` : `${deck.name} is hidden`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save.');
    }
  };
  return (
    <section className="panel form-panel" aria-labelledby="gallery">
      <div>
        <h2 id="gallery">Gallery</h2>
        <span className="hint">
          Decks their owners made discoverable. Hiding one takes it out of the gallery and search
          results; it still opens by its link, and its owners see that it was hidden.
        </span>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {decks === null ? (
        !error && <p className="loading">Loading the gallery…</p>
      ) : decks.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          No deck is discoverable yet. Owners switch it on in Share and access.
        </p>
      ) : (
        <ul className="gallery-list">
          {decks.map((deck) => (
            <li key={deck.id}>
              <div className="field-group" style={{ gap: 2, minWidth: 0 }}>
                <span className="gallery-name">
                  <a href={deck.path} target="_blank" rel="noopener">
                    {deck.name}
                  </a>
                  {deck.hidden && <span className="chip off">Hidden</span>}
                </span>
                <span className="hint">
                  {deck.next ? `Next: ${deck.next}` : 'Nothing coming up'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-quiet"
                aria-label={`${deck.hidden ? 'Show again' : 'Hide'}: ${deck.name}`}
                onClick={() => void toggle(deck)}
              >
                {deck.hidden ? 'Show again' : 'Hide'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Admins only: how this Daymark behaves. Deployment settings stay in the environment. */
export function Settings({
  me,
  instance,
  onSignOut,
}: {
  me: Me;
  instance: Instance;
  onSignOut: () => void;
}) {
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accent, setAccent] = useState<string | null>(null);
  const accentTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    api
      .settings()
      .then(setSettings, (err: unknown) =>
        setError(err instanceof Error ? err.message : 'Couldn’t load the settings.'),
      );
  }, []);

  // Each change saves at once; the screen shows it straight away and reloads if it fails.
  const save = async (patch: SettingsPatch) => {
    if (!settings) return;
    setSettings({ ...settings, ...patch } as InstanceSettings);
    setError(null);
    try {
      setSettings(await api.updateSettings(patch));
      announce('Saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save.');
      // Show what the server has, which other changes made meanwhile may have moved on from.
      await api.settings().then(setSettings, () => undefined);
    }
  };

  const theme = resolveTheme(settings?.defaultTheme);
  const look = (patch: Partial<typeof theme>) =>
    void save({ defaultTheme: { ...settings?.defaultTheme, ...patch } });
  const single = instance.mode === 'single-owner';

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page settings">
        <div className="page-head">
          <div className="field-group">
            <h1>Settings</h1>
            <p className="muted" style={{ margin: 0, fontSize: 16 }}>
              For everyone on this Daymark. Changes save as you make them.
            </p>
          </div>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {settings === null ? (
          !error && <p className="loading">Loading the settings…</p>
        ) : (
          <div className="form-col">
            <People me={me} single={single} />
            <section className="panel form-panel" aria-labelledby="accounts">
              <h2 id="accounts">Accounts</h2>
              <Setting
                title="Mode"
                hint={
                  single
                    ? 'Single owner: one account, and nobody else can sign up.'
                    : 'Several people can have their own decks.'
                }
              >
                <span className="chip">{single ? 'Single owner' : 'Multi-user'}</span>
              </Setting>
              <Setting
                title="Anyone can sign up"
                hint={
                  single
                    ? 'Not in single-owner mode. DAYMARK_MODE sets the mode.'
                    : 'Off: only the accounts that already exist can sign in.'
                }
              >
                {single ? (
                  <span className="chip">Off</span>
                ) : (
                  <Switch
                    on={settings.registration === 'open'}
                    label="Anyone can sign up"
                    onChange={(on) => void save({ registration: on ? 'open' : 'closed' })}
                  />
                )}
              </Setting>
            </section>

            <section className="panel form-panel" aria-labelledby="images">
              <h2 id="images">Photographs</h2>
              <Setting title="Uploads" hint="Owners upload their own photographs.">
                <Switch
                  on={settings.imageSources.uploads}
                  label="Uploads"
                  onChange={(on) =>
                    void save({ imageSources: { ...settings.imageSources, uploads: on } })
                  }
                />
              </Setting>
              <Setting title="Image library" hint="Owners pick from the library admins keep.">
                <Switch
                  on={settings.imageSources.library}
                  label="Image library"
                  onChange={(on) =>
                    void save({ imageSources: { ...settings.imageSources, library: on } })
                  }
                />
              </Setting>
              <Setting
                title="Links to photographs"
                hint="Owners paste an https address of a photograph elsewhere."
              >
                <Switch
                  on={settings.imageSources.urls}
                  label="Links to photographs"
                  onChange={(on) =>
                    void save({ imageSources: { ...settings.imageSources, urls: on } })
                  }
                />
              </Setting>
              <p className="hint" style={{ margin: 0 }}>
                A source you switch off disappears from decks that use it until you switch it back
                on.
              </p>
            </section>

            <section className="panel form-panel" aria-labelledby="front">
              <h2 id="front">Front page</h2>
              <Setting
                title="Landing page"
                hint={
                  <>
                    Shown at <a href="/">{new URL(instance.baseUrl).host}</a>. Off: the address
                    opens sign-in.
                  </>
                }
              >
                <Switch
                  on={settings.landingPage}
                  label="Landing page"
                  onChange={(on) => void save({ landingPage: on })}
                />
              </Setting>
              <Setting
                title="Search engines"
                hint="Let search engines index the landing page. Other decks stay out of search results either way."
              >
                <Switch
                  on={settings.searchIndexing}
                  label="Let search engines index the landing page"
                  onChange={(on) => void save({ searchIndexing: on })}
                />
              </Setting>
              <Setting
                title="Discoverable decks"
                hint={
                  <>
                    Owners may list a deck shared by link in the gallery at{' '}
                    <a href="/explore">/explore</a>, where search engines find it too. Off: every
                    deck is unlisted again at once.
                  </>
                }
              >
                <Switch
                  on={settings.discoverableDecks}
                  label="Allow discoverable decks"
                  onChange={(on) => void save({ discoverableDecks: on })}
                />
              </Setting>
              <Setting
                title="Daymark link on embeds"
                hint="Countdowns embedded on other websites show a small “Daymark” link."
              >
                <Switch
                  on={settings.embedCredit}
                  label="Daymark link on embeds"
                  onChange={(on) => void save({ embedCredit: on })}
                />
              </Setting>
            </section>

            {settings.discoverableDecks && <Gallery />}

            <section className="panel form-panel" aria-labelledby="look">
              <div>
                <h2 id="look">Default look</h2>
                <span className="hint">For every deck and moment that doesn’t choose its own.</span>
              </div>
              <ThemePicker
                name="default-theme"
                legend="Theme"
                hint="Classic is Daymark’s own look. Accent and headlines below adjust whichever is chosen."
                value={settings.defaultTheme.preset ?? 'inherit'}
                inherited="classic"
                compact
                onChange={(choice) =>
                  void save({ defaultTheme: withTheme(settings.defaultTheme, choice) })
                }
              />
              <div className="cols">
                <div className="field-group">
                  <label className="lbl" htmlFor="accent">
                    Accent
                  </label>
                  <input
                    className="field color-field"
                    id="accent"
                    type="color"
                    value={accent ?? theme.accent}
                    onChange={(e) => {
                      // The picker reports every step of a drag; save once it settles.
                      const value = e.target.value;
                      setAccent(value);
                      window.clearTimeout(accentTimer.current);
                      accentTimer.current = window.setTimeout(() => {
                        setAccent(null);
                        look({ accent: value });
                      }, 400);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="headline-style">
                    Headlines
                  </label>
                  <select
                    className="field"
                    id="headline-style"
                    value={theme.headline}
                    onChange={(e) =>
                      look({ headline: e.target.value as (typeof HEADLINES)[number][0] })
                    }
                  >
                    {HEADLINES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="countdown-layout">
                    Countdown
                  </label>
                  <select
                    className="field"
                    id="countdown-layout"
                    value={theme.countdown}
                    onChange={(e) => look({ countdown: e.target.value as CountdownLayout })}
                  >
                    {COUNTDOWN_LAYOUTS.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="seconds">
                    Seconds per photograph
                  </label>
                  <input
                    className="field"
                    id="seconds"
                    type="number"
                    min={3}
                    max={60}
                    key={theme.slideSeconds}
                    defaultValue={theme.slideSeconds}
                    onBlur={(e) => {
                      const n = Math.round(Number(e.target.value));
                      if (n >= 3 && n <= 60 && n !== theme.slideSeconds) look({ slideSeconds: n });
                      else e.target.value = String(theme.slideSeconds);
                    }}
                  />
                </div>
              </div>
              <Setting title="Slow drift" hint="Photographs zoom in slowly while they show.">
                <Switch
                  on={theme.kenBurns !== false}
                  label="Slow drift"
                  onChange={(on) => look({ kenBurns: on })}
                />
              </Setting>
              {Object.keys(settings.defaultTheme).length > 0 && (
                <div>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() => void save({ defaultTheme: {} })}
                  >
                    Back to Daymark’s look
                  </button>
                </div>
              )}
            </section>

            <Updates on={settings.updateCheck} onChange={(on) => save({ updateCheck: on })} />
          </div>
        )}
      </main>
    </>
  );
}
