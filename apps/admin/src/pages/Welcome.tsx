import { useEffect, useState, type FormEvent } from 'react';

import { ApiError, api } from '../api';
import { Link, navigate } from '../router';
import { SignInShell } from './SignIn';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="field-group" style={{ gap: 10 }}>
      <h1>{title}</h1>
      <p className="muted" style={{ margin: 0, fontSize: 16 }}>
        {subtitle}
      </p>
    </div>
  );
}

function Expired() {
  return (
    <SignInShell>
      <Heading
        title="This link has run out"
        subtitle="It was used already, withdrawn, or is too old."
      />
      <p className="notice">
        Ask whoever sent it for a new one. Links work once, and only for a while.
      </p>
      <BackToSignIn />
    </SignInShell>
  );
}

function BackToSignIn() {
  return (
    <p className="muted" style={{ margin: 0, fontSize: 15 }}>
      <Link to="/">Back to sign in</Link>
    </p>
  );
}

function PasswordField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="field-group">
      <label className="lbl" htmlFor={id}>
        {id === 'pw' ? 'Password' : 'New password'}
      </label>
      <input
        className="field"
        id={id}
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={256}
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="hint" id={`${id}-hint`}>
        At least 10 characters.
        {id === 'new-pw' && ' Every device signed in to this account is signed out.'}
      </span>
    </div>
  );
}

/** `/app/invite/<token>`: someone an admin invited makes their account (M21). */
export function AcceptInvite({ token, onSignedIn }: { token: string; onSignedIn: () => void }) {
  const [state, setState] = useState<'loading' | 'open' | 'gone'>('loading');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.invitation(token).then(
      (invite) => {
        setEmail(invite.email ?? '');
        setState('open');
      },
      () => setState('gone'),
    );
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.acceptInvitation(token, { name: name.trim(), email: email.trim(), password });
      navigate('/start', true);
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setState('gone');
      else setError(message(err, 'Something went wrong. Try again.'));
      setBusy(false);
    }
  };

  if (state === 'loading') return <p className="loading">Loading…</p>;
  if (state === 'gone') return <Expired />;
  return (
    <SignInShell>
      <Heading
        title="You’re invited"
        subtitle="Make an account to keep your countdowns on this Daymark."
      />
      <form onSubmit={(e) => void submit(e)}>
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
        <div className="field-group">
          <label className="lbl" htmlFor="email">
            Email
          </label>
          <input
            className="field"
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <PasswordField id="pw" value={password} onChange={setPassword} />
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Create my account'}
        </button>
      </form>
      <BackToSignIn />
    </SignInShell>
  );
}

/** `/app/reset-password?token=…`: choosing a new password from a one-time link (M21). */
export function ResetPassword({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(!token);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      navigate('/', true);
      onDone();
    } catch (err) {
      if (err instanceof ApiError && /token/i.test(err.message)) setGone(true);
      else setError(message(err, 'Something went wrong. Try again.'));
      setBusy(false);
    }
  };

  if (gone) return <Expired />;
  return (
    <SignInShell>
      <Heading title="Choose a new password" subtitle="Then sign in with it." />
      <form onSubmit={(e) => void submit(e)}>
        <PasswordField id="new-pw" value={password} onChange={setPassword} />
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Save new password'}
        </button>
      </form>
      <BackToSignIn />
    </SignInShell>
  );
}

/** `/app/forgot-password`, offered only while mail is configured. */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.askForPasswordLink(email.trim());
      setSent(true);
    } catch (err) {
      setError(message(err, 'Something went wrong. Try again.'));
    }
    setBusy(false);
  };

  return (
    <SignInShell>
      <Heading
        title="Forgot your password?"
        subtitle="We’ll email you a link to choose a new one."
      />
      <form onSubmit={(e) => void submit(e)}>
        <div className="field-group">
          <label className="lbl" htmlFor="email">
            Email
          </label>
          <input
            className="field"
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {sent && (
          <p className="notice" role="status">
            If that address has an account, a link is on its way. It works once, for a day.
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Send me a link'}
        </button>
      </form>
      <BackToSignIn />
    </SignInShell>
  );
}
