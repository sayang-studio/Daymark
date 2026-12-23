// The settings for admins: how this Daymark behaves, apart from what the environment sets. An
// overview says how each part stands; every part has a page of its own under /app/settings.
import {
  COUNTDOWN_LAYOUTS,
  parseDomainList,
  resolveTheme,
  themePreset,
  type CountdownLayout,
  type InstanceSettings,
  type SettingsPatch,
} from '@daymark/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { BackupsPanel, backupLine } from '../BackupsPanel';
import { api, type Instance, type Me, type UpdateStatus } from '../api';
import { Link, navigate } from '../router';
import { ThemePicker, withTheme } from '../ThemePicker';
import { Icon, RowText, Switch, announce } from '../ui';
import { TopBar } from './Dashboard';
import { UnlockPanel } from '../UnlockPanel';
import { Limits, Reports } from './Moderation';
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
    <section className="panel form-panel" aria-label="Updates">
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
          Invitations always work. Everyone who joins by themselves, or by a deck’s link, confirms
          their address by mail first.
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
          One per line, such as example.com. Empty means any domain. An admin’s invitations and
          links skip this list.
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

/** Every part of the settings, in the overview's groups: its address, title and what it is for. */
const GROUPS = [
  {
    title: 'People',
    parts: [
      ['people', 'People', 'Everyone with an account here. Only admins see this.'],
      ['joining', 'Joining', 'Who can make an account.'],
      [
        'second-step',
        'Second step',
        'Ask for more than a password: a passkey, or a code from an authenticator app.',
      ],
      ['limits', 'Limits', 'What each person may keep here. Admins have no limits.'],
      [
        'reports',
        'Reports',
        'Decks and greetings people reported. Owners are told what you hide, never who reported it.',
      ],
    ],
  },
  {
    title: 'Decks',
    parts: [
      ['photographs', 'Photographs', 'Where owners may take photographs from.'],
      ['guests', 'Guests', 'What people may add to decks that aren’t theirs.'],
      ['look', 'Default look', 'For every deck and moment that doesn’t choose its own.'],
    ],
  },
  {
    title: 'This Daymark',
    parts: [
      ['front-page', 'Front page', 'What visitors and search engines find.'],
      ['assistants', 'AI assistants', 'Claude and other assistants, over MCP.'],
      ['backups', 'Backups', 'A copy of everything, and going back to an earlier time.'],
      ['updates', 'Updates', null],
    ],
  },
] as const;

type Part = (typeof GROUPS)[number]['parts'][number][0];

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/** How each part stands, in a few words, for the overview. */
export function partStatus(
  settings: InstanceSettings,
  instance: Pick<Instance, 'mode' | 'mail'>,
): Record<Exclude<Part, 'people' | 'reports' | 'backups'>, string> {
  const { imageSources: from, quotas } = settings;
  const sources = [
    from.uploads && 'uploads',
    from.library && 'library',
    from.urls && 'links',
  ].filter((name) => name !== false);
  const limits = [
    quotas.storageMb !== null && `${String(quotas.storageMb)} MB`,
    quotas.decks !== null && plural(quotas.decks, 'deck', 'decks'),
    quotas.photos !== null && plural(quotas.photos, 'photograph', 'photographs'),
    quotas.videos !== null && plural(quotas.videos, 'video', 'videos'),
  ].filter((limit) => limit !== false);
  const guests = [settings.guestBooks && 'guest books', settings.guestPhotos && 'photos'].filter(
    (name) => name !== false,
  );
  const listed = (words: string[]) => {
    const line = new Intl.ListFormat('en-GB').format(words);
    return line.charAt(0).toUpperCase() + line.slice(1);
  };
  // Without mail nobody can confirm an address, so invitations are the only way in.
  const registration = instance.mail ? settings.registration : 'closed';
  return {
    joining:
      instance.mode === 'single-owner'
        ? 'One owner, nobody else'
        : (REGISTRATION_CHOICES.find(([value]) => value === registration)?.[1] ?? ''),
    'second-step': {
      off: 'Not required',
      admins: 'Required for admins',
      everyone: 'Required for everyone',
    }[settings.secondStep],
    limits: limits.length > 0 ? `${limits.join(' · ')} each` : 'No limits',
    photographs: sources.length > 0 ? listed(sources) : 'None allowed',
    guests: guests.length > 0 ? listed(guests) : 'Off',
    look: themePreset(settings.defaultTheme.preset ?? 'classic').name,
    'front-page': !settings.landingPage
      ? 'Off'
      : settings.searchIndexing
        ? 'On · in search engines'
        : 'On · not in search engines',
    assistants: settings.mcp ? 'On' : 'Off',
    updates: settings.updateCheck ? 'Checked once a day' : 'Not checked',
  };
}

/** The settings at a glance: a line for each part, with how it stands. */
function Overview({ settings, instance }: { settings: InstanceSettings; instance: Instance }) {
  // Counted apart from the settings; a line without its count still opens its part.
  const [people, setPeople] = useState('');
  const [reports, setReports] = useState('');
  const [backup, setBackup] = useState('');
  useEffect(() => {
    api.people().then(
      ({ users, invites }) => {
        const waiting = users.filter((u) => u.awaitingApproval).length;
        setPeople(
          [
            plural(users.length, 'account', 'accounts'),
            waiting > 0 && `${String(waiting)} waiting for approval`,
            invites.length > 0 && plural(invites.length, 'open invitation', 'open invitations'),
          ]
            .filter(Boolean)
            .join(' · '),
        );
      },
      () => undefined,
    );
    api.backups().then(
      (status) => setBackup(backupLine(status)),
      () => undefined,
    );
    api.reports().then(
      ({ open }) => setReports(open.length > 0 ? `${String(open.length)} open` : 'None open'),
      () => undefined,
    );
  }, []);
  const status = { ...partStatus(settings, instance), people, reports, backups: backup };
  return GROUPS.map((group) => (
    <section className="panel form-panel rows-panel" aria-label={group.title} key={group.title}>
      <h2 className="rows-title">{group.title}</h2>
      <ul className="rows">
        {group.parts.map(([part, title]) => (
          <li key={part}>
            <Link className="row-link" to={`/settings/${part}`}>
              <RowText title={title} status={status[part] || '\u00a0'} />
              <Icon name="next" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ));
}

export function Settings({
  me,
  instance,
  part,
  onSignOut,
}: {
  me: Me;
  instance: Instance;
  /** The part whose page is open; anything unknown shows the overview. */
  part?: string | undefined;
  onSignOut: () => void;
}) {
  const open = GROUPS.flatMap((g) => [...g.parts]).find(([id]) => id === part);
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

  const page = (id: Part, settings: InstanceSettings): ReactNode => {
    const single = instance.mode === 'single-owner';
    switch (id) {
      case 'people':
        return (
          <People
            me={me}
            single={single}
            mail={instance.mail}
            providers={instance.providers}
            quotas={settings.quotas}
            unlocking={settings.unlock.on}
          />
        );
      case 'reports':
        return <Reports me={me.id} email={me.email} />;
      case 'limits':
        return (
          <>
            <Limits quotas={settings.quotas} onSave={(quotas) => save({ quotas })} />
            <UnlockPanel unlock={settings.unlock} onSave={(unlock) => save({ unlock })} />
          </>
        );
      case 'backups':
        return <BackupsPanel />;
      case 'updates':
        return <Updates on={settings.updateCheck} onChange={(on) => save({ updateCheck: on })} />;
      case 'joining':
        return (
          <section className="panel form-panel" aria-label="Joining">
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
        );
      case 'second-step':
        return (
          <section className="panel form-panel" aria-label="Second step">
            <fieldset className="plain-fieldset">
              <legend className="lbl">Who needs one</legend>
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
        );
      case 'photographs':
        return (
          <section className="panel form-panel" aria-label="Photographs">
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
              A source you switch off disappears from decks that use it until you switch it back on.
            </p>
          </section>
        );
      case 'front-page':
        return (
          <section className="panel form-panel" aria-label="Front page">
            <Setting
              title="Landing page"
              hint={
                <>
                  Shown at <a href="/">{new URL(instance.baseUrl).host}</a>. Off: the address opens
                  sign-in.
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
        );
      case 'guests':
        return (
          <section className="panel form-panel" aria-label="Guests">
            <Setting
              title="Guest books"
              hint="Owners may open one on a deck, where people signed in here react and leave a short greeting. Off closes them all; nothing is deleted."
            >
              <Switch
                on={settings.guestBooks}
                label="Allow guest books"
                onChange={(on) => void save({ guestBooks: on })}
              />
            </Setting>
            <Setting
              title="Photos from guests"
              hint="People signed in here add photos to a moment, and an owner approves each. They count against the owner’s storage. Off deletes nothing."
            >
              <Switch
                on={settings.guestPhotos}
                label="Allow photos from guests"
                onChange={(on) => void save({ guestPhotos: on })}
              />
            </Setting>
          </section>
        );
      case 'assistants':
        return (
          <section className="panel form-panel" aria-label="AI assistants">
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
        );
      case 'look':
        return (
          <section className="panel form-panel" aria-label="Default look">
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
        );
    }
  };

  // Mails sent before the parts had pages of their own link to #reports.
  useEffect(() => {
    if (!part && location.hash === '#reports') navigate('/settings/reports', true);
  }, [part]);

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page settings">
        <div className="page-head">
          <div className="field-group">
            {open && (
              <Link className="back-link" to="/settings">
                ← Settings
              </Link>
            )}
            <h1>{open ? open[1] : 'Settings'}</h1>
            {open?.[2] && (
              <p className="muted" style={{ margin: 0, fontSize: 16 }}>
                {open[2]}
              </p>
            )}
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
            {open ? page(open[0], settings) : <Overview settings={settings} instance={instance} />}
          </div>
        )}
      </main>
    </>
  );
}
