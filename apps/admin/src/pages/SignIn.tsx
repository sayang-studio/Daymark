// The sign-in screen: password, providers, sign-in links and the second step.
import { useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import { ApiError, PROVIDER_NAMES, api, type Instance, type Provider } from '../api';
import { cancelled, passkeysWork, signInWithPasskey, suggestPasskeys } from '../passkeys';
import { Link, navigate } from '../router';
import { Brand, Icon, ProviderLogo } from '../ui';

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

/** What the sign-in page says after a provider, a link or a confirmation sent someone back (M35). */
const RETURN_ERRORS: Record<string, string> = {
  EMAIL_NOT_CONFIRMED:
    'Confirm your email first: open the link we mailed you, then sign in. No mail? Enter your email and send it again.',
  AWAITING_APPROVAL:
    'Your account is made. An admin of this Daymark lets you in; you can sign in once they have.',
  REGISTRATION_CLOSED:
    'This Daymark is invitation only. Ask someone who runs it for an invitation.',
  DOMAIN_NOT_ALLOWED:
    'That address can’t join here: this Daymark takes new people only from some email domains.',
  account_not_linked:
    'There’s already an account with that address. Sign in to it another way, confirm the address under Your account if it asks, then connect the provider there.',
  "email_doesn't_match": 'That account uses another email address.',
  EMAIL_TAKEN:
    'Another account has that address now, so yours keeps its old one. Sign in with that.',
};
const RETURN_FALLBACK = 'That didn’t work. Try again, or sign in another way.';
const LINK_FALLBACK = 'That link has expired or was used before. Ask for a new one.';

/** Reads what a redirect back to the sign-in page carries (taken out of the address once shown). */
function fromAddress(): {
  code: boolean;
  /** What the link that led here did, if it worked. */
  done: string | null;
  error: string | null;
  unconfirmed: boolean;
} {
  const params = new URLSearchParams(location.search);
  const code = params.get('step') === 'code';
  const raw = params.get('error');
  // The link for a new address (M46) ends on Your account, or here for someone signed out.
  const newEmail = params.get('email') === 'changed';
  const link = newEmail
    ? 'That link has expired or was used before. Sign in with your new email if you opened it before, otherwise with your old one.'
    : LINK_FALLBACK;
  const error = raw
    ? (RETURN_ERRORS[raw] ?? (/token|expired/i.test(raw) ? link : RETURN_FALLBACK))
    : null;
  let done: string | null = null;
  if (!raw && newEmail) done = 'Your email is changed. Sign in with the new one.';
  else if (!raw && params.get('confirmed') === '1') {
    done = 'Your address is confirmed. Sign in to continue.';
  }
  return { code, done, error, unconfirmed: raw === 'EMAIL_NOT_CONFIRMED' };
}

/** The sign-in screen and its variants from the canvas: set-up, sign-up, closed, single owner. */
export function SignIn({
  instance,
  onSignedIn,
  onLeaving,
  notice = null,
  heading = null,
}: {
  instance: Instance;
  onSignedIn: () => void;
  /** A line to show above the form, such as after choosing a new password. */
  notice?: string | null;
  /** Why someone is asked to sign in, such as to report a deck (M38), in place of the welcome. */
  heading?: { title: string; subtitle: string } | null;
  /** Called as a provider or a mailed link is about to take someone away from this page. */
  onLeaving?: () => void;
}) {
  const setup = instance.signUp === 'setup';
  // One password is enough for one account; the server says when there turn out to be more.
  const [several, setSeveral] = useState(false);
  const single = instance.mode === 'single-owner' && !setup && !several;
  const canJoin = instance.signUp === 'open' || instance.signUp === 'approval';
  const [back] = useState(fromAddress);
  const [mode, setMode] = useState<Mode>(setup ? 'sign-up' : 'sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [website, setWebsite] = useState('');
  const [form, setForm] = useState<string | undefined>(undefined);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(back.error);
  // An address not confirmed yet can ask for the link again (M35).
  const [unconfirmed, setUnconfirmed] = useState(back.unconfirmed && instance.mail);
  useEffect(() => {
    if (location.search) history.replaceState(null, '', location.pathname);
  }, []);
  // After a right password, someone with an authenticator app is asked for its code (M31); a
  // provider or a sign-in link lands here with `?step=code` for the same (M35).
  const [needsCode, setNeedsCode] = useState(back.code);
  const [sent, setSent] = useState<'link' | 'joined' | null>(null);
  // The password waits behind a link; someone told to use it, or sent back here, finds it open.
  const [usePassword, setUsePassword] = useState(
    back.done !== null || back.error !== null || notice !== null,
  );
  const openPassword = () => {
    flushSync(() => setUsePassword(true));
    document.getElementById(email.trim() ? 'pw' : 'email')?.focus();
  };

  const signingUp = mode === 'sign-up';
  // The bot guard's signed time (M35), fetched when the sign-up form opens.
  useEffect(() => {
    if (!signingUp || setup) return;
    let live = true;
    api
      .joinForm()
      .then(({ token }) => live && setForm(token))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [signingUp, setup]);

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
        ? instance.signUp === 'approval'
          ? 'An admin of this Daymark lets new people in.'
          : 'An account keeps your decks, photographs and links together.'
        : single
          ? 'This Daymark belongs to one owner. Enter your password to continue.'
          : 'Sign in to manage your decks.';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    try {
      if (signingUp) {
        await api.signUp({
          name: name.trim(),
          email: email.trim(),
          password,
          ...(setup ? {} : { form, website }),
        });
        // The first account is signed in at once and starts with the guided first deck (M18),
        // unless it came here to report one (M38); everyone else confirms their address by mail
        // first (M35).
        if (setup) {
          if (!heading) navigate('/start', true);
          onSignedIn();
        } else {
          onLeaving?.();
          setUsePassword(true);
          setSent('joined');
          setBusy(false);
        }
        return;
      }
      const result = single
        ? await api.signInOwner(password, remember)
        : await api.signIn(email.trim(), password, remember);
      if (result.twoFactorRedirect) {
        setNeedsCode(true);
        setBusy(false);
        return;
      }
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError(single ? 'That password isn’t right.' : 'That email and password don’t match.');
      } else if (err instanceof ApiError && err.code === 'email-needed') {
        setSeveral(true);
        setUsePassword(true);
        setError('This Daymark has more than one account. Enter your email too.');
      } else if (err instanceof ApiError && err.code && RETURN_ERRORS[err.code]) {
        setError(RETURN_ERRORS[err.code] ?? null);
        setUnconfirmed(err.code === 'EMAIL_NOT_CONFIRMED' && instance.mail);
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      }
      setBusy(false);
    }
  };

  const passkey = async (finish = signInWithPasskey) => {
    setBusy(true);
    setError(null);
    try {
      await finish();
      onSignedIn();
    } catch (err) {
      if (!cancelled(err)) {
        setUsePassword(true);
        setError(
          err instanceof ApiError
            ? 'That passkey isn’t one this Daymark knows. Sign in with your password instead.'
            : 'Your browser couldn’t use a passkey here. Sign in with your password instead.',
        );
      }
      setBusy(false);
    }
  };

  // The email field offers this browser's passkeys too. Any other way in stops the offer, and it
  // comes back if that way didn't work.
  const suggesting = !single && !signingUp && !needsCode && !sent && !busy && passkeysWork();
  const picked = useEffectEvent((finish: () => Promise<void>) => void passkey(finish));
  useEffect(
    () => (suggesting ? suggestPasskeys((finish) => picked(finish)) : undefined),
    [suggesting],
  );

  const provider = async (p: Provider) => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.signInWith(p);
      onLeaving?.();
      location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : RETURN_FALLBACK);
      setBusy(false);
    }
  };

  const signInLink = async () => {
    if (!email.trim()) {
      setError('Enter your email first, and we’ll send a link there.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.signInLink(email.trim());
      onLeaving?.();
      setSent('link');
    } catch (err) {
      setError(err instanceof Error ? err.message : RETURN_FALLBACK);
    }
    setBusy(false);
  };

  const confirmAgain = async () => {
    if (!email.trim()) {
      setError('Enter your email above, then send the confirmation again.');
      return;
    }
    setBusy(true);
    try {
      await api.sendConfirmation(email.trim());
      onLeaving?.();
      setUnconfirmed(false);
      setError(null);
      setSent('joined');
    } catch (err) {
      setError(err instanceof Error ? err.message : RETURN_FALLBACK);
    }
    setBusy(false);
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

  if (sent) {
    return (
      <SignInShell>
        <div className="field-group" style={{ gap: 10 }}>
          <h1>Check your mail</h1>
          <p className="muted" style={{ margin: 0, fontSize: 16 }}>
            {sent === 'link'
              ? `If ${email.trim()} may sign in here, a link is on its way. It works once, for 15 minutes.`
              : `We sent a link to ${email.trim()}. Open it to confirm your address; it works for 24 hours.`}
          </p>
        </div>
        <p className="notice" role="status">
          {sent === 'link'
            ? 'Open the link on this device to sign in.'
            : instance.signUp === 'approval'
              ? 'Once your address is confirmed, an admin lets you in.'
              : 'Then sign in with your password.'}
        </p>
        <button
          type="button"
          className="linkish"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setSent(null);
            setMode('sign-in');
            setPassword('');
          }}
        >
          Back to sign in
        </button>
      </SignInShell>
    );
  }

  const offerPasskey = !setup && !signingUp && passkeysWork();
  // Providers sign people in, and make accounts where anyone may join (M35).
  const offerProviders = !setup && !single && (!signingUp || canJoin);
  const providers = offerProviders ? instance.providers : [];
  const offerLink = !setup && !single && !signingUp && instance.magicLink;
  // Behind a link only where everyone has another way in: a passkey button alone helps nobody
  // who hasn't made one yet.
  const hidePassword = !signingUp && !usePassword && (providers.length > 0 || offerLink);
  // One way per line, unless there are so many that a laptop's window needs them side by side.
  // Making an account asks for a name too, so there is room for one line less.
  const ways = providers.length + (offerPasskey ? 1 : 0) + (offerLink ? 1 : 0);
  const many = ways > (signingUp ? 2 : 3);

  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>{title}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16 }}>
          {subtitle}
        </p>
      </div>
      {(notice || back.done) && (
        <p className="notice" role="status">
          {notice ?? back.done}
        </p>
      )}
      {(providers.length > 0 || offerPasskey) && (
        <>
          <div className={many ? 'signin-ways many' : 'signin-ways'}>
            {providers.map((p) => (
              <button
                key={p}
                type="button"
                className="btn btn-quiet btn-wide btn-tall"
                disabled={busy}
                onClick={() => void provider(p)}
              >
                <ProviderLogo provider={p} />
                <span>
                  <span className="signin-verb">Continue with </span>
                  {PROVIDER_NAMES[p]}
                </span>
              </button>
            ))}
            {offerPasskey && (
              <button
                type="button"
                className="btn btn-quiet btn-wide btn-tall"
                disabled={busy}
                onClick={() => void passkey()}
              >
                <Icon name="key" size={20} />
                Sign in with a passkey
              </button>
            )}
          </div>
          <div className="or">{signingUp ? 'or with a password' : 'or with your email'}</div>
        </>
      )}
      <form
        onSubmit={(e) => {
          if (!hidePassword) return void submit(e);
          e.preventDefault();
          if (offerLink) void signInLink();
          else openPassword();
        }}
      >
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
              autoComplete={signingUp ? 'username' : 'username webauthn'}
              required
              // It appears only once the server asks for it: go on from there.
              autoFocus={several}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        )}
        {signingUp && !setup && (
          // Only bots fill this in (M35); people never see it, and screen readers skip it.
          <div className="honeypot" aria-hidden="true">
            <label htmlFor="website">Website</label>
            <input
              id="website"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>
        )}
        {!hidePassword && (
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
        )}
        {!signingUp && !hidePassword && (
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
          <div className="notice error" role="alert">
            {error}
            {unconfirmed && (
              <>
                {' '}
                <button
                  type="button"
                  className="linkish"
                  disabled={busy}
                  onClick={() => void confirmAgain()}
                >
                  Send the confirmation again
                </button>
              </>
            )}
          </div>
        )}
        {(!hidePassword || offerLink) && (
          <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
            {busy
              ? 'One moment…'
              : signingUp
                ? 'Create account'
                : hidePassword
                  ? 'Email me a sign-in link'
                  : 'Sign in'}
          </button>
        )}
        {hidePassword && (
          <button
            type="button"
            className="linkish"
            style={{ alignSelf: 'center' }}
            disabled={busy}
            onClick={openPassword}
          >
            Use a password instead
          </button>
        )}
        {offerLink && !hidePassword && (
          <button
            type="button"
            className="btn btn-quiet btn-wide"
            disabled={busy}
            onClick={() => void signInLink()}
          >
            Email me a sign-in link instead
          </button>
        )}
      </form>
      {!setup && canJoin && (
        <p className="muted" style={{ margin: 0, fontSize: 15 }}>
          {signingUp ? 'Already have an account? ' : 'New here? '}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setMode(signingUp ? 'sign-in' : 'sign-up');
              setError(null);
              setUnconfirmed(false);
            }}
          >
            {signingUp ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      )}
      {!setup && !single && instance.signUp === 'closed' && (
        <p className="notice">
          New accounts are by invitation on this server. Ask its administrator for one.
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
