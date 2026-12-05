// The account screen's “Signing in” panel (M31): passkeys, and a code from an authenticator app
// with its recovery codes. The add-a-second-step screen uses the same parts.
import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { ApiError, api, type Passkey, type SignInMethods } from './api';
import { addPasskey, cancelled, passkeysWork } from './passkeys';
import { download, qrSvg } from './qr';
import { announce } from './ui';

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

type Status = { error?: string; done?: string } | null;

function StatusLine({ status }: { status: Status }) {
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
}: {
  methods: SignInMethods;
  onChanged: () => void;
  /** Opens straight at the password, for the add-a-second-step screen. */
  startNow?: boolean;
}) {
  const [flow, setFlow] = useState<AppFlow>(
    startNow ? { step: 'password', purpose: 'start' } : { step: 'idle' },
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const withPassword = async (purpose: 'start' | 'codes' | 'off', password: string) => {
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
        setFlow({ step: 'idle' });
        setStatus({ done: 'Turned off. Your password alone signs you in now.' });
        announce('Authenticator app turned off');
        onChanged();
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

  const on = methods.app;
  return (
    <div className="method-split">
      <div className="method-head">
        <div className="field-group" style={{ gap: 2 }}>
          <span className="actions" style={{ gap: 10, alignItems: 'center' }}>
            <h3>Code from an authenticator app</h3>
            <span className={on ? 'chip ok' : 'chip off'}>{on ? 'On' : 'Off'}</span>
          </span>
          <span className="hint">
            After your password, Daymark asks for the 6-digit code the app shows.
          </span>
        </div>
        {!on && flow.step === 'idle' && (
          <button
            className="btn btn-primary"
            onClick={() => setFlow({ step: 'password', purpose: 'start' })}
          >
            Set up
          </button>
        )}
      </div>

      {on && flow.step === 'idle' && (
        <>
          <p style={{ margin: 0, fontSize: 15 }}>
            You have <strong>{methods.recoveryCodesLeft ?? 0} of 10 recovery codes</strong> left.
          </p>
          <div className="actions">
            <button
              className="btn btn-quiet"
              onClick={() => setFlow({ step: 'password', purpose: 'codes' })}
            >
              Make new recovery codes
            </button>
            <button
              className="btn btn-quiet"
              onClick={() => setFlow({ step: 'password', purpose: 'off' })}
            >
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
          onCancel={() => {
            setFlow({ step: 'idle' });
            setStatus(null);
          }}
        />
      )}
      {flow.step === 'scan' && (
        <AppSetup
          uri={flow.uri}
          onCancel={() => setFlow({ step: 'idle' })}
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
          }}
        />
      )}
      <StatusLine status={status} />
    </div>
  );
}

function PasskeyRow({ passkey, onChanged }: { passkey: Passkey; onChanged: () => void }) {
  const [renaming, setRenaming] = useState(false);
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
      setRenaming(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    }
    setBusy(false);
  };
  return (
    <li className="method-row">
      {renaming ? (
        <form
          className="actions"
          style={{ flex: 1, alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.renamePasskey(passkey.id, name.trim()), 'Passkey renamed');
          }}
        >
          <div className="field-group" style={{ flex: 1, minWidth: 200 }}>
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
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Save
          </button>
          <button className="btn btn-quiet" type="button" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <span className="person">
            <span>{label}</span>
            <span>
              {passkey.createdAt ? `Added ${DAY.format(new Date(passkey.createdAt))}` : 'Added'}
              {passkey.backedUp && ' · synced'}
            </span>
          </span>
          <span className="actions">
            <button
              className="btn btn-quiet"
              aria-label={`Rename ${label}`}
              onClick={() => setRenaming(true)}
            >
              Rename
            </button>
            <button
              className="btn btn-quiet"
              aria-label={`Remove ${label}`}
              disabled={busy}
              onClick={() => void run(() => api.removePasskey(passkey.id), 'Passkey removed')}
            >
              Remove
            </button>
          </span>
        </>
      )}
      {error && (
        <p className="notice error" role="alert" style={{ flexBasis: '100%' }}>
          {error}
        </p>
      )}
    </li>
  );
}

/** Passkeys: the list, with a button to add one on this device or a phone. */
export function PasskeyMethod({
  methods,
  onChanged,
}: {
  methods: SignInMethods;
  onChanged: () => void;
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
    <div className="field-group" style={{ gap: 0 }}>
      <div className="method-head" style={{ paddingBottom: 8 }}>
        <div className="field-group" style={{ gap: 2 }}>
          <h3>Passkeys</h3>
          <span className="hint">
            {works
              ? 'Sign in with your fingerprint, face or screen lock instead of a password.'
              : 'This browser can’t make passkeys. Try a current Chrome, Safari, Edge or Firefox.'}
          </span>
        </div>
        <button className="btn btn-quiet" disabled={busy || !works} onClick={() => void add()}>
          Add a passkey
        </button>
      </div>
      {methods.passkeys.length > 0 && (
        <ul className="plain-list" aria-label="Your passkeys">
          {methods.passkeys.map((p) => (
            <PasskeyRow key={p.id} passkey={p} onChanged={onChanged} />
          ))}
        </ul>
      )}
      <StatusLine status={status} />
    </div>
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

/** The account screen's panel. */
export function SignInPanel() {
  const { methods, error, reload } = useSignInMethods();
  return (
    <section className="panel form-panel" aria-labelledby="signing-in">
      <div className="field-group" style={{ gap: 4 }}>
        <h2 id="signing-in">Signing in</h2>
        <span className="hint">
          A passkey signs you in without your password. A code from an app means your password alone
          isn’t enough.
        </span>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {!methods && !error && <p className="loading">Loading…</p>}
      {methods && (
        <>
          <PasskeyMethod methods={methods} onChanged={reload} />
          <AppMethod methods={methods} onChanged={reload} />
        </>
      )}
    </section>
  );
}
