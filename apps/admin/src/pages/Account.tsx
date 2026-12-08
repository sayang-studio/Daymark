// The account screen: everyone's own name, email, password, devices, passkeys, providers and
// tokens.
import { useEffect, useState, type FormEvent } from 'react';

import { ApiError, api, type Instance, type Me } from '../api';
import { SignInPanel, useSignInMethods } from '../SignInPanel';
import { StoragePanel } from '../StoragePanel';
import { TokensPanel } from '../TokensPanel';
import { announce } from '../ui';
import { TopBar } from './Dashboard';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

type Status = { error?: string; done?: string } | null;

function Status({ status, id }: { status: Status; id: string }) {
  if (status?.error) {
    return (
      <p className="notice error" role="alert" id={id}>
        {status.error}
      </p>
    );
  }
  if (status?.done) {
    return (
      <p className="notice" role="status" id={id}>
        {status.done}
      </p>
    );
  }
  return null;
}

/**
 * Everyone's own account: name, email, password, other devices (M21), passkeys and two-step
 * sign-in (M31), connected providers (M35) and access tokens (M29).
 */
export function Account({
  me,
  instance,
  onChanged,
  onSignOut,
}: {
  me: Me;
  instance: Instance;
  onChanged: () => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState(me.name);
  const [email, setEmail] = useState(me.email);
  const [emailPassword, setEmailPassword] = useState('');
  const [profile, setProfile] = useState<Status>(null);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [others, setOthers] = useState(true);
  const [password, setPassword] = useState<Status>(null);

  const [devices, setDevices] = useState<number | null>(null);
  const [devicesStatus, setDevicesStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  // An account made with a provider or a link has no password (M35): its address and password
  // panels change, and an address still to confirm says so.
  const { methods } = useSignInMethods();
  const hasPassword = methods?.password ?? true;
  const [confirmStatus, setConfirmStatus] = useState<Status>(null);

  const countDevices = () =>
    api.sessions().then(
      (list) => setDevices(list.length),
      () => setDevices(null),
    );
  useEffect(() => {
    void countDevices();
  }, []);

  const emailChanged = hasPassword && email.trim().toLowerCase() !== me.email;

  const confirmAgain = async () => {
    setBusy(true);
    setConfirmStatus(null);
    try {
      await api.confirmEmail();
      setConfirmStatus({ done: `Sent. Open the link in your mail to ${me.email}.` });
    } catch (err) {
      setConfirmStatus({ error: message(err, 'Couldn’t send it.') });
    }
    setBusy(false);
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProfile(null);
    try {
      if (name.trim() !== me.name) await api.updateName(name.trim());
      let pending: string | undefined;
      if (emailChanged) {
        pending = (await api.changeEmail(email.trim(), emailPassword)).pendingEmail;
        setEmailPassword('');
        if (pending) setEmail(me.email);
      }
      const done = pending
        ? `Saved. Open the link we sent to ${pending}: your email changes when you do.`
        : 'Saved.';
      setProfile({ done });
      announce(done);
      onChanged();
    } catch (err) {
      setProfile({ error: message(err, 'Couldn’t save.') });
    }
    setBusy(false);
  };

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setPassword(null);
    try {
      await api.changePassword(current, next, others);
      setCurrent('');
      setNext('');
      setPassword({
        done: others ? 'Changed. Your other devices are signed out.' : 'Changed.',
      });
      announce('Password changed');
      void countDevices();
    } catch (err) {
      const wrong = err instanceof ApiError && err.status === 400 && /password/i.test(err.message);
      setPassword({
        error: wrong ? 'Check your current password.' : message(err, 'Couldn’t change it.'),
      });
    }
    setBusy(false);
  };

  const signOutOthers = async () => {
    setBusy(true);
    setDevicesStatus(null);
    try {
      await api.signOutOthers();
      setDevicesStatus({ done: 'Your other devices are signed out.' });
      announce('Signed out everywhere else');
      void countDevices();
    } catch (err) {
      setDevicesStatus({ error: message(err, 'Couldn’t sign them out.') });
    }
    setBusy(false);
  };

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page narrow">
        <div className="page-head">
          <div className="field-group">
            <h1>Your account</h1>
            <p className="muted" style={{ margin: 0, fontSize: 16 }}>
              Signed in as {me.email}
            </p>
          </div>
        </div>
        <div className="form-col">
          {methods && !methods.emailConfirmed && (
            <div className="notice" role="status">
              Confirm {me.email}: we sent a link there. Until then, password links can’t reach you.{' '}
              {instance.mail && (
                <button
                  type="button"
                  className="linkish"
                  disabled={busy}
                  onClick={() => void confirmAgain()}
                >
                  Send it again
                </button>
              )}
              <Status status={confirmStatus} id="confirm-status" />
            </div>
          )}
          <form
            className="panel form-panel"
            aria-labelledby="profile"
            onSubmit={(e) => void saveProfile(e)}
          >
            <h2 id="profile">Name and email</h2>
            <div className="cols wide-cols">
              <div className="field-group">
                <label className="lbl" htmlFor="account-name">
                  Name
                </label>
                <input
                  className="field"
                  id="account-name"
                  autoComplete="name"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="lbl" htmlFor="account-email">
                  Email
                </label>
                <input
                  className="field"
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  required
                  readOnly={!hasPassword}
                  value={hasPassword ? email : me.email}
                  aria-describedby="account-email-hint"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>
            <span className="hint" id="account-email-hint">
              {hasPassword
                ? 'You sign in with this email.'
                : 'Your account has no password, so its address can’t change here.'}
            </span>
            {emailChanged && (
              <div className="field-group">
                <label className="lbl" htmlFor="email-password">
                  Your password, to change the email
                </label>
                <input
                  className="field"
                  id="email-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                />
              </div>
            )}
            <Status status={profile} id="profile-status" />
            <div>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                Save
              </button>
            </div>
          </form>

          {hasPassword && (
            <form
              className="panel form-panel"
              aria-labelledby="password"
              onSubmit={(e) => void savePassword(e)}
            >
              <h2 id="password">Password</h2>
              <input
                type="email"
                autoComplete="username"
                value={me.email}
                readOnly
                hidden
                aria-hidden="true"
              />
              <div className="cols wide-cols">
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
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={others}
                  onChange={(e) => setOthers(e.target.checked)}
                />
                Sign out my other devices too
              </label>
              <Status status={password} id="password-status" />
              <div>
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  Change password
                </button>
              </div>
            </form>
          )}

          <SignInPanel providers={instance.providers} />

          <section className="panel form-panel" aria-labelledby="devices">
            <h2 id="devices">Devices</h2>
            <p style={{ margin: 0, fontSize: 15 }}>
              {devices === null ? (
                'You may be signed in on other devices too.'
              ) : devices <= 1 ? (
                'You’re signed in on this device only.'
              ) : (
                <>
                  You’re signed in on <strong>{devices} devices</strong>, this one included.
                </>
              )}
            </p>
            <Status status={devicesStatus} id="devices-status" />
            <div>
              <button
                className="btn btn-quiet"
                disabled={busy || devices === 1}
                onClick={() => void signOutOthers()}
              >
                Sign out everywhere else
              </button>
            </div>
          </section>

          <StoragePanel />

          <TokensPanel instance={instance} />

          <div className="account-foot">
            <span className="hint">
              {me.role === 'admin'
                ? 'Another admin can delete your account in Settings.'
                : 'To delete your account, ask an admin of this Daymark.'}
            </span>
            <button className="btn btn-quiet" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </div>
      </main>
    </>
  );
}
