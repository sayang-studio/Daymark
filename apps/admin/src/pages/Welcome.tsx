// Screens reached from a link: accepting an invitation, and forgetting or resetting a password.
import { useEffect, useState, type FormEvent } from 'react';

import type { DeckRole } from '@daymark/core';

import { ApiError, api, type Me } from '../api';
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

const ROLE_WORDS: Record<DeckRole, string> = {
  owner: 'an owner: you’ll build it with them, share it and invite others',
  editor: 'an editor: you’ll add moments, photographs and words with them',
  viewer: 'a viewer: you’ll see it while it’s private',
};

type DeckInvite = { name: string; role: DeckRole; invitedBy: string | null };

/**
 * `/app/invite/<token>`: someone an admin invited makes their account (M21), or someone invited to
 * a deck (M23) joins it, signed in already, by signing in, or by making an account for it, which
 * waits until its address is confirmed where mail is set up.
 */
export function AcceptInvite({
  token,
  me,
  onSignedIn,
}: {
  token: string;
  /** Who is signed in here, if anyone. */
  me: Me | null;
  onSignedIn: () => void;
}) {
  const [state, setState] = useState<'loading' | 'open' | 'gone'>('loading');
  const [deck, setDeck] = useState<DeckInvite | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The account is made and waits for its address, and maybe for an admin. */
  const [waiting, setWaiting] = useState<{ email: string | null; approval: boolean } | null>(null);

  useEffect(() => {
    api.invitation(token).then(
      (invite) => {
        setEmail(invite.email ?? '');
        setDeck(invite.deck);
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
      if (deck && signingIn) {
        await api.signIn(email.trim(), password, true);
        await join();
        return;
      }
      const made = await api.acceptInvitation(token, {
        name: name.trim(),
        email: email.trim(),
        password,
      });
      if (made.confirm || made.approval) {
        setWaiting({ email: made.confirm ?? null, approval: made.approval === true });
        return;
      }
      // A deck's invitation opens the deck; an admin's, the guided first deck.
      navigate(deck ? '/' : '/start', true);
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setState('gone');
      else setError(message(err, 'Something went wrong. Try again.'));
      setBusy(false);
    }
  };

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const joined = await api.joinDeck(token);
      navigate(`/decks/${joined.id}`, true);
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setState('gone');
      else setError(message(err, 'Something went wrong. Try again.'));
      setBusy(false);
    }
  };

  if (state === 'loading') return <p className="loading">Loading…</p>;
  if (state === 'gone') return <Expired />;
  if (waiting && !waiting.email) {
    return (
      <SignInShell>
        <Heading title="Your account is made" subtitle="An admin of this Daymark lets you in." />
        <p className="notice" role="status">
          {`After that, sign in with your password, and you’ll find ${deck?.name ?? 'the deck'} among your decks.`}
        </p>
        <BackToSignIn />
      </SignInShell>
    );
  }
  if (waiting) {
    return (
      <SignInShell>
        <Heading
          title="Check your mail"
          subtitle={`We sent a link to ${waiting.email ?? ''}. Open it to confirm your address; it works for 24 hours.`}
        />
        <p className="notice" role="status">
          {waiting.approval
            ? 'Once your address is confirmed, an admin lets you in.'
            : `Then sign in with your password, and you’ll find ${deck?.name ?? 'the deck'} among your decks.`}
        </p>
        <BackToSignIn />
      </SignInShell>
    );
  }
  const heading = deck ? (
    <Heading
      title={`Join ${deck.name}`}
      subtitle={`${deck.invitedBy ?? 'Someone'} invited you as ${ROLE_WORDS[deck.role]}.`}
    />
  ) : (
    <Heading
      title="You’re invited"
      subtitle="Make an account to keep your countdowns on this Daymark."
    />
  );
  if (deck && me) {
    return (
      <SignInShell>
        {heading}
        <p style={{ margin: 0, fontSize: 15 }}>
          Signed in as <strong>{me.email}</strong>
        </p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" disabled={busy} onClick={() => void join()}>
          {busy ? 'One moment…' : 'Join the deck'}
        </button>
        <p className="muted" style={{ margin: 0, fontSize: 15 }}>
          The link works once. <Link to="/">Not now</Link>
        </p>
      </SignInShell>
    );
  }
  return (
    <SignInShell>
      {heading}
      <form onSubmit={(e) => void submit(e)}>
        {!signingIn && (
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
        {signingIn ? (
          <div className="field-group">
            <label className="lbl" htmlFor="pw">
              Password
            </label>
            <input
              className="field"
              id="pw"
              type="password"
              autoComplete="current-password"
              required
              maxLength={256}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        ) : (
          <PasswordField id="pw" value={password} onChange={setPassword} />
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy
            ? 'One moment…'
            : signingIn
              ? 'Sign in and join'
              : deck
                ? 'Make my account and join'
                : 'Create my account'}
        </button>
      </form>
      {deck ? (
        <p className="muted" style={{ margin: 0, fontSize: 15 }}>
          {signingIn ? 'New here? ' : 'Already have an account? '}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setSigningIn(!signingIn);
              setError(null);
            }}
          >
            {signingIn ? 'Make an account instead' : 'Sign in to join'}
          </button>
        </p>
      ) : (
        <BackToSignIn />
      )}
    </SignInShell>
  );
}

/** `/app/reset-password?token=…`: choosing a new password from a one-time link (M21). */
export function ResetPassword({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(!token);
  // A link that was used already says so now, not after a new password is typed. If asking fails,
  // saving still tells.
  useEffect(() => {
    if (!token) return;
    let live = true;
    api.passwordLinkWorks(token).then(
      ({ works }) => live && !works && setGone(true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [token]);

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
