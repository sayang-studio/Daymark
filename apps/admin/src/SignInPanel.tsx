// The account screen's “Signing in” panel (M31): a line for each way in, for the authenticator app
// and for the devices, whose details open in a dialog. The add-a-second-step screen uses the same parts.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';

import {
  ApiError,
  PROVIDER_NAMES,
  api,
  type Passkey,
  type Provider,
  type SignInMethods,
} from './api';
import { addPasskey, cancelled, passkeysWork } from './passkeys';
import { download, qrSvg } from './qr';
import { announce, Dialog } from './ui';

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export type Status = { error?: string; done?: string } | null;

export function StatusLine({ status }: { status: Status }) {
  if (status?.error) {
    return (
      <p className="notice error" role="alert">
        {status.error}
      </p>
    );
  }
  if (status?.done) {
    return (
      <p className="notice" role="status">
        {status.done}
      </p>
    );
  }
  return null;
}

const wrongPassword = (err: unknown) =>
  err instanceof ApiError && err.status === 400 && /password/i.test(err.message);

/** What went wrong adding a passkey, in words; `null` when the person just closed the sheet. */
export function passkeyError(err: unknown): string | null {
  if (cancelled(err)) return null;
  if (err instanceof ApiError && /fresh/i.test(err.message)) {
    return 'For your safety, sign out and in again, then add the passkey.';
  }
  if (err instanceof Error && err.name === 'InvalidStateError') {
    return 'This device already holds a passkey for your account.';
  }
  return 'Your browser couldn’t make a passkey here. Try again, or use another device.';
}

/** The secret in an `otpauth://` link, in groups of four for typing into an app by hand. */
export function typedKey(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret') ?? '';
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

/** Asks for the password before a change to how someone signs in. */
function PasswordStep({
  id,
  action,
  busy,
  onSubmit,
  onCancel,
}: {
  id: string;
  action: string;
  busy: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="field-group"
      style={{ gap: 12 }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit(password);
      }}
    >
      <div className="field-group" style={{ maxWidth: 360 }}>
        <label className="lbl" htmlFor={id}>
          Your password
        </label>
        <input
          className="field"
          id={id}
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div className="actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {action}
        </button>
        <button className="btn btn-quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Ten recovery codes, shown once, to copy or keep as a file. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <div className="field-group" style={{ gap: 14 }}>
      <div role="status" className="field-group" style={{ gap: 4 }}>
        <strong style={{ fontWeight: 500, fontSize: 16 }}>Save your recovery codes</strong>
        <span className="hint">
          If you lose your phone, each code signs you in once. They show only now.
        </span>
      </div>
      <ul className="recovery-codes" aria-label="Recovery codes">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="actions">
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true);
                announce('Recovery codes copied');
              },
              () => setCopied(false),
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() =>
            download(
              new Blob([`Daymark recovery codes for ${location.host}\n\n${text}\n`], {
                type: 'text/plain',
              }),
              'daymark-recovery-codes.txt',
            )
          }
        >
          Download
        </button>
        <button type="button" className="btn btn-primary" onClick={onDone}>
          I’ve saved them
        </button>
      </div>
    </div>
  );
}

type AppFlow =
  | { step: 'idle' }
  | { step: 'password'; purpose: 'start' | 'codes' | 'off' }
  | { step: 'scan'; uri: string; codes: string[] }
  | { step: 'codes'; codes: string[] };

/** Setting up the authenticator app: the QR code, the key, and the first code to confirm it. */
function AppSetup({
  uri,
  onConfirmed,
  onCancel,
}: {
  uri: string;
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const svg = useMemo(() => qrSvg(uri), [uri]);
  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.confirmApp(code.replace(/\s/g, ''));
      onConfirmed();
    } catch {
      setError('That code isn’t right. Check the time on your phone and try the newest one.');
      setBusy(false);
    }
  };
  return (
    <form className="field-group" style={{ gap: 14 }} onSubmit={(e) => void confirm(e)}>
      <ol className="setup-steps">
        <li>
          Scan this with an authenticator app on your phone.
          <div className="actions" style={{ marginTop: 12, gap: 20, alignItems: 'center' }}>
            <div
              className="totp-qr"
              role="img"
              aria-label="QR code for your authenticator app"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            <div className="field-group" style={{ gap: 6, minWidth: 220, flex: 1 }}>
              <span className="hint">Can’t scan it? Type this key instead:</span>
              <code className="totp-key">{typedKey(uri)}</code>
            </div>
          </div>
        </li>
        <li>
          <div className="field-group" style={{ maxWidth: 280 }}>
            <label className="lbl" htmlFor="app-code">
              Enter the code it shows
            </label>
            <input
              className="field"
              id="app-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9 ]{6,8}"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        </li>
      </ol>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          Turn on
        </button>
        <button className="btn btn-quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The authenticator app: off, being set up, on with its recovery codes. */
export function AppMethod({
  methods,
  onChanged,
  startNow = false,
  onClose,
  onCodes,
}: {
  methods: SignInMethods;
  onChanged: () => void;
  /** Opens straight at the password, to set the app up without another press. */
  startNow?: boolean;
  /** Set in the account's dialog, which has the heading and closes when a change is done. */
  onClose?: () => void;
  /** Whether recovery codes are on screen, which show only once: the dialog stays open for them. */
  onCodes?: (showing: boolean) => void;
}) {
  const [flow, setFlow] = useState<AppFlow>(
    startNow && methods.password ? { step: 'password', purpose: 'start' } : { step: 'idle' },
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const withPassword = async (purpose: 'start' | 'codes' | 'off', password?: string) => {
    setBusy(true);
    setStatus(null);
    try {
      if (purpose === 'start') {
        const made = await api.startApp(password);
        setFlow({ step: 'scan', uri: made.totpURI, codes: made.backupCodes });
      } else if (purpose === 'codes') {
        const made = await api.newRecoveryCodes(password);
        setFlow({ step: 'codes', codes: made.backupCodes });
        onChanged();
      } else {
        await api.turnOffApp(password);
        announce('Authenticator app turned off');
        onChanged();
        onClose?.();
      }
    } catch (err) {
      setStatus({
        error: wrongPassword(err)
          ? 'Check your password.'
          : err instanceof Error
            ? err.message
            : 'Something went wrong. Try again.',
      });
    }
    setBusy(false);
  };

  // An account without a password (M35) goes straight on: there is nothing to ask for.
  const ask = (purpose: 'start' | 'codes' | 'off') =>
    methods.password ? setFlow({ step: 'password', purpose }) : void withPassword(purpose);
  const started = useRef(false);
  useEffect(() => {
    if (startNow && !methods.password && !started.current) {
      started.current = true;
      void withPassword('start');
    }
    // Once, when the add-a-second-step screen opens.
  }, []);

  const showing = flow.step === 'codes';
  useEffect(() => onCodes?.(showing), [showing, onCodes]);

  const on = methods.app;
  const cancel = () => {
    setFlow({ step: 'idle' });
    setStatus(null);
    if (!on) onClose?.();
  };
  return (
    <div className="method">
      {!onClose && <h2>Code from an authenticator app</h2>}
      <p className="muted" style={{ margin: 0 }}>
        {methods.password
          ? 'After your password, Daymark asks for the 6-digit code the app shows.'
          : 'After you sign in, Daymark asks for the 6-digit code the app shows.'}
      </p>
      {!on && flow.step === 'idle' && (
        <div>
          <button className="btn btn-primary" disabled={busy} onClick={() => ask('start')}>
            Set up
          </button>
        </div>
      )}

      {on && flow.step === 'idle' && (
        <>
          <p style={{ margin: 0, fontSize: 15 }}>
            You have <strong>{methods.recoveryCodesLeft ?? 0} of 10 recovery codes</strong> left.
          </p>
          <div className="actions">
            <button className="btn btn-quiet" disabled={busy} onClick={() => ask('codes')}>
              Make new recovery codes
            </button>
            <button className="btn btn-quiet" disabled={busy} onClick={() => ask('off')}>
              Turn off
            </button>
          </div>
        </>
      )}

      {flow.step === 'password' && (
        <PasswordStep
          id={`app-password-${flow.purpose}`}
          busy={busy}
          action={
            flow.purpose === 'start'
              ? 'Continue'
              : flow.purpose === 'codes'
                ? 'Make new codes'
                : 'Turn off'
          }
          onSubmit={(password) => void withPassword(flow.purpose, password)}
          onCancel={cancel}
        />
      )}
      {flow.step === 'scan' && (
        <AppSetup
          uri={flow.uri}
          onCancel={cancel}
          onConfirmed={() => {
            setFlow({ step: 'codes', codes: flow.codes });
            announce('Authenticator app turned on');
          }}
        />
      )}
      {flow.step === 'codes' && (
        <RecoveryCodes
          codes={flow.codes}
          onDone={() => {
            setFlow({ step: 'idle' });
            onChanged();
            onClose?.();
          }}
        />
      )}
      <StatusLine status={status} />
    </div>
  );
}

function PasskeyRow({ passkey, onChanged }: { passkey: Passkey; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(passkey.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = passkey.name || 'Passkey';
  const run = async (task: () => Promise<unknown>, said: string) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      announce(said);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    }
    setBusy(false);
  };
  return (
    <li>
      {editing ? (
        <form
          className="passkey-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.renamePasskey(passkey.id, name.trim()), 'Passkey renamed');
          }}
        >
          <div className="field-group">
            <label className="lbl" htmlFor={`passkey-${passkey.id}`}>
              Name
            </label>
            <input
              className="field"
              id={`passkey-${passkey.id}`}
              required
              maxLength={80}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              Save
            </button>
            <button className="btn btn-quiet" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              className="btn btn-quiet danger-text"
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.removePasskey(passkey.id), 'Passkey removed')}
            >
              Remove
            </button>
          </div>
        </form>
      ) : (
        <>
          <RowText
            title={label}
            status={`${passkey.createdAt ? `Added ${DAY.format(new Date(passkey.createdAt))}` : 'Added'}${passkey.backedUp ? ' · synced' : ''}`}
          />
          <button
            className="btn btn-quiet"
            aria-label={`Edit ${label}`}
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        </>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** Passkeys: the list, with a button to add one on this device or a phone. */
function PasskeysDialog({
  methods,
  onChanged,
  onClose,
}: {
  methods: SignInMethods;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const works = passkeysWork();
  const add = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await addPasskey();
      setStatus({ done: 'Added. Next time, sign in with it instead of your password.' });
      announce('Passkey added');
      onChanged();
    } catch (err) {
      const said = passkeyError(err);
      if (said) setStatus({ error: said });
    }
    setBusy(false);
  };
  return (
    <Dialog label="Passkeys" onClose={onClose}>
      <div className="dialog-body">
        <h2>Passkeys</h2>
        <p className="muted" style={{ margin: 0 }}>
          {works
            ? 'Sign in with your fingerprint, face or screen lock instead of a password.'
            : 'This browser can’t make passkeys. Try a current Chrome, Safari, Edge or Firefox.'}
        </p>
        {methods.passkeys.length > 0 && (
          <ul className="rows ruled" aria-label="Your passkeys">
            {methods.passkeys.map((p) => (
              <PasskeyRow key={p.id} passkey={p} onChanged={onChanged} />
            ))}
          </ul>
        )}
        <StatusLine status={status} />
        <button
          className="btn btn-primary"
          type="button"
          disabled={busy || !works}
          onClick={() => void add()}
        >
          Add a passkey
        </button>
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** The new password, with the current one to allow it. */
function PasswordDialog({
  email,
  onClose,
  onDone,
}: {
  email: string;
  onClose: () => void;
  onDone: (done: string) => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [others, setOthers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next, others);
      announce('Password changed');
      onDone(others ? 'Password changed. Your other devices are signed out.' : 'Password changed.');
    } catch (err) {
      setError(
        wrongPassword(err)
          ? 'Check your current password.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t change it.',
      );
      setBusy(false);
    }
  };
  return (
    <Dialog label="Change password" onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        <h2>Change password</h2>
        {/* For password managers, which file the new password under this address. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden aria-hidden />
        <div className="field-group">
          <label className="lbl" htmlFor="current-password">
            Current password
          </label>
          <input
            className="field"
            id="current-password"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="new-password">
            New password
          </label>
          <input
            className="field"
            id="new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={256}
            aria-describedby="new-password-hint"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <span className="hint" id="new-password-hint">
            At least 10 characters.
          </span>
        </div>
        <label className="check">
          <input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />
          Sign out my other devices too
        </label>
        {error && <StatusLine status={{ error }} />}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Change password
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** How someone's sign-in methods load, and reload after a change. */
export function useSignInMethods() {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api.signInMethods().then(
      (m) => {
        setMethods(m);
        setError(null);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : 'Couldn’t load them.'),
    );
  useEffect(() => {
    void load();
  }, []);
  return { methods, error, reload: () => void load() };
}

/** A line's name and, under it, how it stands. */
export function RowText({
  title,
  status,
  id,
  ok = false,
}: {
  title: string;
  status: ReactNode;
  id?: string;
  ok?: boolean;
}) {
  return (
    <div className="row-text">
      <strong>{title}</strong>
      <span className={ok ? 'hint ok' : 'hint'} id={id}>
        {status}
      </span>
    </div>
  );
}

/**
 * Google, Facebook and GitHub connected to this account (M35): connecting sends the browser to the
 * provider and back; the last way in can't be disconnected.
 */
function useProviders(
  methods: SignInMethods,
  providers: Provider[],
  onChanged: () => void,
): { rows: ReactNode; status: Status } {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(() => {
    const params = new URLSearchParams(location.search);
    const linked = params.get('linked') as Provider | null;
    const error = params.get('error');
    if (!linked && !error) return null;
    if (error) {
      return {
        error:
          error === 'EMAIL_NOT_CONFIRMED'
            ? 'Confirm your email first, then connect it.'
            : /email/i.test(error)
              ? 'That account uses another email address, or hasn’t confirmed it.'
              : 'That didn’t connect. Try again.',
      };
    }
    return linked && linked in PROVIDER_NAMES
      ? { done: `${PROVIDER_NAMES[linked]} is connected.` }
      : null;
  });
  useEffect(() => {
    if (/[?&](linked|error)=/.test(location.search)) {
      history.replaceState(null, '', location.pathname);
    }
  }, []);
  // Shown: every provider with keys, and any already connected (keys may since have gone).
  const shown = [
    ...new Set<Provider>([...providers, ...methods.providers.map((p) => p.providerId)]),
  ].filter((p) => p in PROVIDER_NAMES);
  const lastWayIn = !methods.password && methods.providers.length <= 1;

  const connect = async (p: Provider) => {
    setBusy(true);
    setStatus(null);
    try {
      const { url } = await api.connect(p);
      location.assign(url);
    } catch (err) {
      setStatus({
        error:
          err instanceof ApiError && err.code === 'EMAIL_NOT_CONFIRMED'
            ? 'Confirm your email first, then connect it.'
            : err instanceof Error
              ? err.message
              : 'That didn’t connect. Try again.',
      });
      setBusy(false);
    }
  };
  const disconnect = async (id: string, p: Provider) => {
    setBusy(true);
    setStatus(null);
    try {
      await api.disconnect(id);
      setStatus({ done: `${PROVIDER_NAMES[p]} is disconnected.` });
      announce(`${PROVIDER_NAMES[p]} disconnected`);
      onChanged();
    } catch (err) {
      setStatus({ error: err instanceof Error ? err.message : 'Couldn’t disconnect it.' });
    }
    setBusy(false);
  };

  const rows = shown.map((p) => {
    const link = methods.providers.find((l) => l.providerId === p);
    const name = PROVIDER_NAMES[p];
    return (
      <li key={p}>
        <RowText
          title={name}
          id={`provider-${p}`}
          ok={Boolean(link)}
          status={
            link ? (lastWayIn ? 'Connected, your only way in' : 'Connected') : 'Not connected'
          }
        />
        {link ? (
          <button
            className="btn btn-quiet"
            aria-label={`Disconnect ${name}`}
            aria-describedby={`provider-${p}`}
            disabled={busy || lastWayIn}
            onClick={() => void disconnect(link.id, p)}
          >
            Disconnect
          </button>
        ) : (
          providers.includes(p) && (
            <button
              className="btn btn-quiet"
              aria-label={`Connect ${name}`}
              disabled={busy}
              onClick={() => void connect(p)}
            >
              Connect
            </button>
          )
        )}
      </li>
    );
  });
  return { rows, status };
}

function passkeyWords(passkeys: Passkey[]): string {
  const [first] = passkeys;
  if (!first) return 'None yet';
  return passkeys.length === 1
    ? `1: ${first.name || 'Passkey'}`
    : `${String(passkeys.length)} added`;
}

/** The account screen's panel: every way in, the extra protection and the devices, a line each. */
export function SignInPanel({
  email,
  methods,
  error,
  reload,
  providers = [],
}: {
  email: string;
  methods: SignInMethods | null;
  error: string | null;
  reload: () => void;
  providers?: Provider[];
}) {
  return (
    <section className="panel form-panel rows-panel" aria-labelledby="signing-in">
      <h2 id="signing-in">Signing in</h2>
      {error && <StatusLine status={{ error }} />}
      {methods ? (
        <SignInRows email={email} methods={methods} reload={reload} providers={providers} />
      ) : (
        !error && <p className="loading">Loading…</p>
      )}
    </section>
  );
}

function SignInRows({
  email,
  methods,
  reload,
  providers,
}: {
  email: string;
  methods: SignInMethods;
  reload: () => void;
  providers: Provider[];
}) {
  const id = useId();
  const [open, setOpen] = useState<'password' | 'passkeys' | 'app' | null>(null);
  const [devices, setDevices] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const connected = useProviders(methods, providers, reload);

  const countDevices = () =>
    api.sessions().then(
      (list) => setDevices(list.length),
      () => setDevices(null),
    );
  useEffect(() => {
    void countDevices();
  }, []);

  const signOutOthers = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await api.signOutOthers();
      setStatus({ done: 'Your other devices are signed out.' });
      announce('Signed out everywhere else');
      void countDevices();
    } catch (err) {
      setStatus({ error: err instanceof Error ? err.message : 'Couldn’t sign them out.' });
    }
    setBusy(false);
  };
  const close = () => setOpen(null);

  return (
    <>
      <StatusLine status={status ?? connected.status} />
      <h3 id={`${id}-in`}>Ways in</h3>
      <ul className="rows" aria-labelledby={`${id}-in`}>
        <li>
          <RowText
            title="Password"
            status={
              methods.password ? 'Set' : 'None. A connected account or a link by mail gets you in.'
            }
          />
          {methods.password && (
            <button
              className="btn btn-quiet"
              aria-label="Change password"
              onClick={() => setOpen('password')}
            >
              Change
            </button>
          )}
        </li>
        <li>
          <RowText
            title="Passkeys"
            ok={methods.passkeys.length > 0}
            status={passkeyWords(methods.passkeys)}
          />
          <button
            className="btn btn-quiet"
            aria-label={methods.passkeys.length > 0 ? 'Manage passkeys' : 'Add a passkey'}
            onClick={() => setOpen('passkeys')}
          >
            {methods.passkeys.length > 0 ? 'Manage' : 'Add'}
          </button>
        </li>
        {connected.rows}
      </ul>

      <h3 id={`${id}-extra`}>Extra protection</h3>
      <ul className="rows" aria-labelledby={`${id}-extra`}>
        <li>
          <RowText
            title="Authenticator app"
            ok={methods.app}
            status={
              methods.app
                ? `On · ${String(methods.recoveryCodesLeft ?? 0)} of 10 recovery codes left`
                : 'Off'
            }
          />
          <button
            className="btn btn-quiet"
            aria-label={
              methods.app ? 'Manage the authenticator app' : 'Set up the authenticator app'
            }
            onClick={() => setOpen('app')}
          >
            {methods.app ? 'Manage' : 'Set up'}
          </button>
        </li>
      </ul>

      <h3 id={`${id}-where`}>Where you’re signed in</h3>
      <ul className="rows" aria-labelledby={`${id}-where`}>
        <li>
          <RowText
            title={
              devices === null
                ? 'This device'
                : devices <= 1
                  ? 'This device only'
                  : `${String(devices)} devices`
            }
            status={
              devices === null
                ? 'You may be signed in on others too.'
                : devices <= 1
                  ? 'Nowhere else'
                  : 'This one included'
            }
          />
          {devices !== null && devices <= 1 ? null : (
            <button className="btn btn-quiet" disabled={busy} onClick={() => void signOutOthers()}>
              Sign out others
            </button>
          )}
        </li>
      </ul>

      {open === 'password' && (
        <PasswordDialog
          email={email}
          onClose={close}
          onDone={(done) => {
            close();
            setStatus({ done });
            void countDevices();
          }}
        />
      )}
      {open === 'passkeys' && (
        <PasskeysDialog methods={methods} onChanged={reload} onClose={close} />
      )}
      {open === 'app' && (
        <AppDialog
          methods={methods}
          onChanged={reload}
          onClose={() => {
            close();
            reload();
          }}
        />
      )}
    </>
  );
}

function AppDialog({
  methods,
  onChanged,
  onClose,
}: {
  methods: SignInMethods;
  onChanged: () => void;
  onClose: () => void;
}) {
  // As it was when opened: turning the app on reloads the methods while the dialog is up.
  const [startNow] = useState(!methods.app);
  const [codes, setCodes] = useState(false);
  return (
    <Dialog label="Authenticator app" onClose={onClose} keepOnBackdrop locked={codes}>
      <div className="dialog-body">
        <h2>Authenticator app</h2>
        <AppMethod
          methods={methods}
          startNow={startNow}
          onChanged={onChanged}
          onClose={onClose}
          onCodes={setCodes}
        />
        {methods.app && !codes && (
          <div className="dialog-actions">
            <button className="btn btn-quiet" type="button" onClick={onClose}>
              Done
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
