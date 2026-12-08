// The settings screen for admins: how this Daymark behaves, apart from what the environment sets.
import {
  COUNTDOWN_LAYOUTS,
  parseDomainList,
  resolveTheme,
  type CountdownLayout,
  type InstanceSettings,
  type SettingsPatch,
} from '@daymark/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api, type Instance, type Me, type UpdateStatus } from '../api';
import { ThemePicker, withTheme } from '../ThemePicker';
import { Switch, announce } from '../ui';
import { TopBar } from './Dashboard';
import { QuotaSettings, Reports } from './Moderation';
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

/** Admins only: how this Daymark behaves. Deployment settings stay in the environment. */
/** Who must sign in with more than a password (M31), as the settings screen offers it. */
const SECOND_STEP_CHOICES: [InstanceSettings['secondStep'], string, string][] = [
  ['off', 'Nobody', 'Everyone may add one in their account.'],
  ['admins', 'Admins', 'Admins without one are asked to add it at their next sign-in.'],
  ['everyone', 'Everyone', 'Nobody is signed out now; each person is asked at their next sign-in.'],
];

/** Who may make an account by themselves (M35); invitations always work. */
const REGISTRATION_CHOICES: [InstanceSettings['registration'], string, string][] = [
  ['open', 'Open', 'Anyone may make an account and start right away.'],
  ['approval', 'With approval', 'Anyone may ask; an admin lets them in from People.'],
  ['closed', 'Invitation only', 'Only people an admin or a deck invites.'],
];

/** Registration and the email domains that may join (M35). Joining needs mail to confirm with. */
function Registration({
  settings,
  mail,
  onSave,
}: {
  settings: InstanceSettings;
  mail: boolean;
  onSave: (patch: SettingsPatch) => void;
}) {
  const saved = settings.signUpDomains.join('\n');
  const [domains, setDomains] = useState(saved);
  useEffect(() => setDomains(saved), [saved]);
  const list = parseDomainList(domains);
  const changed = list.join('\n') !== saved;
  return (
    <>
      {!mail && (
        <p className="notice" role="status">
          Mail isn’t set up on this Daymark, so people join by invitation only. Self-hosting → Mail
          says how to add it.
        </p>
      )}
      <fieldset className="plain-fieldset">
        <legend className="lbl">Who can make an account</legend>
        <span className="hint">
          Invitations always work. Everyone who joins by themselves confirms their address by mail
          first.
        </span>
        {REGISTRATION_CHOICES.map(([value, label, hint]) => (
          <label className="radio" key={value}>
            <input
              type="radio"
              name="registration"
              value={value}
              disabled={!mail && value !== 'closed'}
              checked={(mail ? settings.registration : 'closed') === value}
              onChange={() => onSave({ registration: value })}
            />
            <span>
              {label}
              <span className="hint">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <form
        className="field-group"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ signUpDomains: list });
        }}
      >
        <label className="lbl" htmlFor="sign-up-domains">
          Email domains that may join
        </label>
        <textarea
          className="field"
          id="sign-up-domains"
          rows={3}
          spellCheck={false}
          aria-describedby="sign-up-domains-hint"
          value={domains}
          onChange={(e) => setDomains(e.target.value)}
        />
        <span className="hint" id="sign-up-domains-hint">
          One per line, such as example.com. Empty means any domain. Invitations skip this list.
        </span>
        <div>
          <button className="btn btn-quiet" type="submit" disabled={!changed}>
            Save domains
          </button>
        </div>
      </form>
    </>
  );
}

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
            <Reports me={me.id} email={me.email} />
            <People me={me} single={single} quotas={settings.quotas} />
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
              {!single && (
                <Registration
                  settings={settings}
                  mail={instance.mail}
                  onSave={(patch) => void save(patch)}
                />
              )}
            </section>

            <section className="panel form-panel" aria-labelledby="signing-in">
              <div className="field-group" style={{ gap: 4 }}>
                <h2 id="signing-in">Signing in</h2>
                <span className="hint">
                  Ask for more than a password: a passkey, or a code from an authenticator app.
                </span>
              </div>
              <fieldset className="plain-fieldset">
                <legend className="lbl">Require a second step</legend>
                {SECOND_STEP_CHOICES.map(([value, label, hint]) => (
                  <label className="radio" key={value}>
                    <input
                      type="radio"
                      name="second-step"
                      value={value}
                      checked={settings.secondStep === value}
                      onChange={() => void save({ secondStep: value })}
                    />
                    <span>
                      {label}
                      <span className="hint">{hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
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
                title="Decks in search results"
                hint="Owners may let search engines find a deck shared by link. Off: every deck is out of search results again at once."
              >
                <Switch
                  on={settings.discoverableDecks}
                  label="Let owners open decks to search engines"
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

            <section className="panel form-panel" aria-labelledby="guests">
              <h2 id="guests">Guests</h2>
              <Setting
                title="Guest books"
                hint="Lets owners open a guest book on their decks, where people signed in here react to a moment and leave a short greeting. Off: every guest book is closed; nothing is deleted."
              >
                <Switch
                  on={settings.guestBooks}
                  label="Allow guest books"
                  onChange={(on) => void save({ guestBooks: on })}
                />
              </Setting>
              <Setting
                title="Photos from guests"
                hint="Lets owners ask for photos on their decks: people signed in here add them to a moment, and an owner approves each before it shows. They count against the deck owner’s storage. Off: no deck takes photos; nothing is deleted."
              >
                <Switch
                  on={settings.guestPhotos}
                  label="Allow photos from guests"
                  onChange={(on) => void save({ guestPhotos: on })}
                />
              </Setting>
            </section>

            <section className="panel form-panel" aria-labelledby="assistants">
              <h2 id="assistants">AI assistants</h2>
              <Setting
                title="MCP endpoint"
                hint={
                  <>
                    Lets Claude Code, Claude Desktop and other MCP clients read and edit decks at{' '}
                    <code>{new URL('/mcp', instance.baseUrl).href}</code>, signed in with an access
                    token from someone’s account. Off: the address answers nobody.
                  </>
                }
              >
                <Switch
                  on={settings.mcp}
                  label="MCP endpoint for AI assistants"
                  onChange={(on) => void save({ mcp: on })}
                />
              </Setting>
            </section>

            <QuotaSettings quotas={settings.quotas} onSave={(quotas) => save({ quotas })} />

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
