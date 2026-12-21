// Deleting one's own account (M51): what goes with it, and the password or a fresh sign-in first.
import { useEffect, useState, type FormEvent } from 'react';

import { ApiError, api } from './api';
import { StatusLine } from './SignInPanel';
import { Dialog } from './ui';

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

export function DeleteAccountDialog({
  hasPassword,
  onClose,
}: {
  hasPassword: boolean;
  onClose: () => void;
}) {
  const [what, setWhat] = useState<{ decks: number; uploads: number; lastAdmin: boolean } | null>(
    null,
  );
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .myRemoval()
      .then(setWhat, (err: unknown) =>
        setError(err instanceof Error ? err.message : 'Couldn’t count your decks.'),
      );
  }, []);

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.deleteMyAccount(hasPassword ? password : undefined);
      // Everything on screen belonged to the account: start over, signed out.
      location.assign('/app');
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'wrong-password'
          ? 'Check your password.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t delete your account.',
      );
      setBusy(false);
    }
  };

  return (
    <Dialog label="Delete your account" onClose={onClose}>
      <form onSubmit={(e) => void remove(e)}>
        <h2>Delete your account?</h2>
        {!what && !error && <p className="loading">Counting your decks…</p>}
        {what?.lastAdmin && (
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
            You are the only admin of this Daymark. Make someone else an admin in Settings → People
            first.
          </p>
        )}
        {what && !what.lastAdmin && (
          <>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
              Your account goes, and with it <strong>{plural(what.decks, 'deck', 'decks')}</strong>{' '}
              and{' '}
              <strong>{plural(what.uploads, 'uploaded photograph', 'uploaded photographs')}</strong>
              . Links to those decks stop working. A deck with another owner stays with them. This
              can’t be undone.
            </p>
            {hasPassword && (
              <div className="field-group">
                <label className="lbl" htmlFor="delete-password">
                  Your password
                </label>
                <input
                  className="field"
                  id="delete-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}
          </>
        )}
        {error && <StatusLine status={{ error }} />}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Keep it
          </button>
          {what && !what.lastAdmin && (
            <button className="btn btn-danger" type="submit" disabled={busy}>
              Delete my account
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
