import { useState, type FormEvent, type ReactNode } from 'react';

import { ApiError, api, type Instance } from '../api';
import { Link, navigate } from '../router';
import { Brand } from '../ui';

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
}: {
  instance: Instance;
  onSignedIn: () => void;
  /** A line to show above the form, such as after choosing a new password. */
  notice?: string | null;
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

  const signingUp = mode === 'sign-up';
  const title = setup
    ? 'Welcome to Daymark'
    : signingUp
      ? 'Start your first deck'
      : single
        ? 'Welcome home'
        : 'Welcome back';
  const subtitle = setup
    ? 'Create the first account. It looks after this Daymark and its settings.'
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
      // A new account starts with the guided first deck (M18).
      if (signingUp) {
        await api.signUp(name.trim(), email.trim(), password);
        navigate('/start', true);
      } else if (single) await api.signInOwner(password, remember);
      else await api.signIn(email.trim(), password, remember);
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
