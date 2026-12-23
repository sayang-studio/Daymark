// The account screen: everyone's own name, email, password, devices, passkeys, providers and
// tokens.
import { useEffect, useState, type FormEvent } from 'react';

import { api, type Instance, type Me } from '../api';
import { DeleteAccountDialog } from '../DeleteAccount';
import { emailChangeWords } from '../email-change';
import { SignInPanel, StatusLine, useSignInMethods, type Status } from '../SignInPanel';
import { StoragePanel } from '../StoragePanel';
import { TokensPanel } from '../TokensPanel';
import { announce, Dialog, RowText } from '../ui';
import { TopBar } from './Dashboard';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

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
  const signIn = useSignInMethods();
  const { methods } = signIn;
  const [editing, setEditing] = useState(false);
  // The Android app and the privacy page link straight to deleting the account.
  const [deleting, setDeleting] = useState(() => location.hash === '#delete');
  // Back from the link sent to a new address (M46): said once, then taken out of the address.
  const [profile, setProfile] = useState<Status>(() => emailChangeWords(location.search, me.email));
  useEffect(() => {
    if (/[?&]email=/.test(location.search)) history.replaceState(null, '', location.pathname);
  }, []);
  const [busy, setBusy] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState<Status>(null);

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

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page narrow">
        <div className="page-head">
          <h1>Your account</h1>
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
              <StatusLine status={confirmStatus} />
            </div>
          )}
          <section className="panel form-panel rows-panel" aria-label="Name and email">
            <div className="rows">
              <div className="row">
                <RowText title={me.name} status={me.email} />
                <button
                  className="btn btn-quiet"
                  aria-label="Edit name and email"
                  onClick={() => setEditing(true)}
                >
                  Edit
                </button>
              </div>
            </div>
            <StatusLine status={profile} />
          </section>

          <SignInPanel {...signIn} email={me.email} providers={instance.providers} />

          <StoragePanel />

          <TokensPanel instance={instance} />

          <div className="account-foot">
            <button className="btn btn-quiet" onClick={onSignOut}>
              Sign out
            </button>
            <button className="btn btn-plain danger-text" onClick={() => setDeleting(true)}>
              Delete my account
            </button>
          </div>
        </div>
      </main>
      {deleting && (methods ?? signIn.error) && (
        <DeleteAccountDialog
          hasPassword={methods?.password ?? true}
          onClose={() => {
            setDeleting(false);
            if (location.hash) history.replaceState(null, '', location.pathname);
          }}
        />
      )}
      {editing && (
        <ProfileDialog
          me={me}
          hasPassword={methods?.password ?? true}
          onClose={() => setEditing(false)}
          onSaved={(done) => {
            setEditing(false);
            setProfile({ done });
            announce(done);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function ProfileDialog({
  me,
  hasPassword,
  onClose,
  onSaved,
}: {
  me: Me;
  /** An account made with a provider or a link has none (M35), and can't change its address. */
  hasPassword: boolean;
  onClose: () => void;
  onSaved: (done: string) => void;
}) {
  const [name, setName] = useState(me.name);
  const [email, setEmail] = useState(me.email);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailChanged = hasPassword && email.trim().toLowerCase() !== me.email;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (name.trim() !== me.name) await api.updateName(name.trim());
      const pending = emailChanged
        ? (await api.changeEmail(email.trim(), password)).pendingEmail
        : undefined;
      onSaved(
        pending
          ? `Saved. Open the link we sent to ${pending}: your email changes when you do.`
          : 'Saved.',
      );
    } catch (err) {
      setError(message(err, 'Couldn’t save.'));
      setBusy(false);
    }
  };

  return (
    <Dialog label="Name and email" onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        <h2>Name and email</h2>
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
            value={email}
            aria-describedby="account-email-hint"
            onChange={(e) => setEmail(e.target.value)}
          />
          <span className="hint" id="account-email-hint">
            {hasPassword
              ? 'You sign in with this email.'
              : 'Your account has no password, so its address can’t change here.'}
          </span>
        </div>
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
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}
        {error && <StatusLine status={{ error }} />}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
