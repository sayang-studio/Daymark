import { useState, type FormEvent, type ReactNode } from 'react';

import { ApiError, api, type Instance } from '../api';
import { cancelled, passkeysWork, signInWithPasskey } from '../passkeys';
import { Link, navigate } from '../router';
import { Brand, Icon } from '../ui';

/** The sign-in screens' frame: the form on the left, the dusk picture on the right. */
export function SignInShell({ children }: { children: ReactNode }) {
  return (
    <div className="signin">
      <main>
        <Brand size={26} />
        <div className="signin-body">
          <div className="signin-card">{children}</div>
        </div>
        <p className="hint" style={{ margin: 0 }}>
          Daymark on {location.host}
        </p>
      </main>
      <aside aria-hidden="true">
        <div className="scene" />
        <div className="shade" />
        <div className="words">
          <span>Something to look forward to</span>
          <span>Every good day starts as a date on the calendar.</span>
        </div>
      </aside>
    </div>
  );
}

type Mode = 'sign-in' | 'sign-up';

/** The sign-in screen and its variants from the canvas: set-up, sign-up, closed, single owner. */
export function SignIn({
  instance,
  onSignedIn,
  notice = null,
  heading = null,
}: {
  instance: Instance;
  onSignedIn: () => void;
  /** A line to show above the form, such as after choosing a new password. */
  notice?: string | null;
  /** Why someone is asked to sign in, such as to report a deck (M38), in place of the welcome. */
  heading?: { title: string; subtitle: string } | null;
}) {
  const setup = instance.signUp === 'setup';
  const single = instance.mode === 'single-owner' && !setup;
  const [mode, setMode] = useState<Mode>(setup ? 'sign-up' : 'sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a right password, someone with an authenticator app is asked for its code (M31).
  const [needsCode, setNeedsCode] = useState(false);

  const signingUp = mode === 'sign-up';
  const asked = heading && !setup && !signingUp ? heading : null;
  const title = setup
    ? 'Welcome to Daymark'
    : asked
      ? asked.title
      : signingUp
        ? 'Start your first deck'
        : single
          ? 'Welcome home'
          : 'Welcome back';
  const subtitle = setup
    ? 'Create the first account. It looks after this Daymark and its settings.'
    : asked
      ? asked.subtitle
      : signingUp
        ? 'An account keeps your decks, photographs and links together.'
        : single
          ? 'This Daymark belongs to one owner. Enter your password to continue.'
          : 'Sign in to manage your decks.';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // A new account starts with the guided first deck (M18), unless it came here to report one.
      if (signingUp) {
        await api.signUp(name.trim(), email.trim(), password);
        if (!heading) navigate('/start', true);
      } else {
        const result = single
          ? await api.signInOwner(password, remember)
          : await api.signIn(email.trim(), password, remember);
        if (result.twoFactorRedirect) {
          setNeedsCode(true);
          setBusy(false);
          return;
        }
      }
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError(single ? 'That password isn’t right.' : 'That email and password don’t match.');
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      }
      setBusy(false);
    }
  };

  const passkey = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithPasskey();
      onSignedIn();
    } catch (err) {
      if (!cancelled(err)) {
        setError(
          err instanceof ApiError
            ? 'That passkey isn’t one this Daymark knows. Sign in with your password instead.'
            : 'Your browser couldn’t use a passkey here. Sign in with your password instead.',
        );
      }
      setBusy(false);
    }
  };

  if (needsCode) {
    return (
      <SecondStepForm
        onSignedIn={onSignedIn}
        onBack={() => {
          setNeedsCode(false);
          setPassword('');
        }}
      />
    );
  }

  const offerPasskey = !setup && !signingUp && passkeysWork();

  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>{title}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16 }}>
          {subtitle}
        </p>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {offerPasskey && (
        <>
          <button
            type="button"
            className="btn btn-quiet btn-wide btn-tall"
            disabled={busy}
            onClick={() => void passkey()}
          >
            <Icon name="key" size={20} />
            Sign in with a passkey
          </button>
          <div className="or">or with your password</div>
        </>
      )}
      <form onSubmit={(e) => void submit(e)}>
        {signingUp && (
          <div className="field-group">
            <label className="lbl" htmlFor="name">
              Your name
            </label>
            <input
              className="field"
              id="name"
              autoComplete="name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        )}
        {!single && (
          <div className="field-group">
            <label className="lbl" htmlFor="email">
              Email
            </label>
            <input
              className="field"
              id="email"
              type="email"
              autoComplete={signingUp ? 'username' : 'email'}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        )}
        <div className="field-group">
          <div className="label-row">
            <label className="lbl" htmlFor="pw">
              Password
            </label>
            {!signingUp && instance.mail && (
              <Link to="/forgot-password" className="small-link">
                Forgot it?
              </Link>
            )}
          </div>
          <input
            className="field"
            id="pw"
            type="password"
            autoComplete={signingUp ? 'new-password' : 'current-password'}
            required
            minLength={signingUp ? 10 : 1}
            aria-describedby={signingUp ? 'pw-hint' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {signingUp && (
            <span className="hint" id="pw-hint">
              At least 10 characters.
            </span>
          )}
        </div>
        {!signingUp && (
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Keep me signed in on this device
          </label>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'One moment…' : signingUp ? 'Create account' : 'Sign in'}
        </button>
      </form>
      {!setup && instance.signUp === 'open' && (
        <p className="muted" style={{ margin: 0, fontSize: 15 }}>
          {signingUp ? 'Already have an account? ' : 'New here? '}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setMode(signingUp ? 'sign-in' : 'sign-up');
              setError(null);
            }}
          >
            {signingUp ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      )}
      {!setup && !single && instance.signUp === 'closed' && (
        <p className="notice">
          New accounts are switched off on this server. Ask its administrator for an invitation.
        </p>
      )}
    </SignInShell>
  );
}

/**
 * The second step at sign-in (M31): the code from an authenticator app, or one of the recovery
 * codes. The password was right; the server holds that in a short-lived cookie.
 */
function SecondStepForm({ onSignedIn, onBack }: { onSignedIn: () => void; onBack: () => void }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (recovery) await api.signInRecoveryCode(code, trust);
      else await api.signInCode(code.replace(/\s/g, ''), trust);
      onSignedIn();
    } catch (err) {
      const expired = err instanceof ApiError && /cookie|expired/i.test(err.message);
      setError(
        expired
          ? 'That took too long. Go back and sign in again.'
          : err instanceof ApiError && err.status === 429
            ? err.message
            : recovery
              ? 'That recovery code isn’t right, or it was used before.'
              : 'That code isn’t right. Check the time on your phone and try the newest one.',
      );
      setBusy(false);
    }
  };

  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>{recovery ? 'Use a recovery code' : 'One more step'}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16 }}>
          {recovery
            ? 'Each of the ten codes you saved works once.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
      </div>
      <form onSubmit={(e) => void submit(e)}>
        <div className="field-group">
          <label className="lbl" htmlFor="code">
            {recovery ? 'Recovery code' : 'Code'}
          </label>
          <input
            className={recovery ? 'field' : 'field code-field'}
            id="code"
            key={recovery ? 'recovery' : 'code'}
            inputMode={recovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoCapitalize="off"
            spellCheck={false}
            required
            maxLength={recovery ? 20 : 8}
            pattern={recovery ? undefined : '[0-9 ]{6,8}'}
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          Don’t ask on this device for 30 days
        </label>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Continue'}
        </button>
      </form>
      <div className="field-group" style={{ gap: 4 }}>
        <button
          type="button"
          className="linkish"
          onClick={() => {
            setRecovery(!recovery);
            setCode('');
            setError(null);
          }}
        >
          {recovery ? 'Use the code from my app instead' : 'Use a recovery code instead'}
        </button>
        <span className="hint">
          Lost your phone and your codes? An admin of this Daymark can send you a new password link,
          which also turns the second step off.
        </span>
      </div>
      <button
        type="button"
        className="linkish"
        style={{ alignSelf: 'flex-start' }}
        onClick={onBack}
      >
        Back to sign in
      </button>
    </SignInShell>
  );
}
