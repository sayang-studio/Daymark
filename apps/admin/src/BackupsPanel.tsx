// Backups for admins (M54): how the last one went, one now, and on Cloudflare going back to an
// earlier time, which asks for a typed word first.
import { useEffect, useState, type FormEvent } from 'react';

import { api, type BackupStatus } from './api';
import { announce } from './ui';

const GUIDE = 'https://github.com/sayang-studio/Daymark/blob/main/docs/self-hosting.md';

const when = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** One line on the last backup, for the panel and the settings overview. */
export function backupLine(status: BackupStatus | null): string {
  if (!status) return '';
  if (status.kind === 'none') return 'None made here';
  const { last } = status;
  if (!last) return 'None yet';
  return last.ok ? `Last ${when(last.at)}` : `Failed ${when(last.at)}`;
}

/** `datetime-local`'s value for a moment, in the browser's own zone. */
function localValue(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function BackupsPanel() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(() => localValue(Date.now() - 3600_000));
  const [word, setWord] = useState('');
  const [going, setGoing] = useState<string | null>(null);
  const [undoWord, setUndoWord] = useState('');

  const load = () =>
    api.backups().then(setStatus, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Couldn’t load the backups.');
    });
  useEffect(() => {
    void load();
  }, []);

  const backUp = async () => {
    setBusy(true);
    setError(null);
    try {
      const done = await api.backUp();
      announce(done.ok ? 'Backed up' : 'The backup failed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The backup failed.');
    } finally {
      setBusy(false);
      await load();
    }
  };

  const restore = async (e: FormEvent) => {
    e.preventDefault();
    const moment = new Date(at).getTime();
    if (Number.isNaN(moment)) return setError('Choose a date and time.');
    await goBack(async () => {
      const { restoringTo } = await api.restoreBackup(new Date(moment).toISOString(), word);
      return restoringTo;
    });
  };

  const undo = (e: FormEvent, to: number) => {
    e.preventDefault();
    void goBack(async () => {
      await api.undoRestore(undoWord);
      return new Date(to).toISOString();
    });
  };

  const goBack = async (call: () => Promise<string>) => {
    setError(null);
    setBusy(true);
    try {
      setGoing(await call());
      // The server starts again at the earlier time in a moment; then photographs the database
      // shows again are copied back from the backup.
      await new Promise((resolve) => setTimeout(resolve, 8000));
      await api.backUp().catch(() => undefined);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t go back.');
      setBusy(false);
    }
  };

  if (!status) {
    return (
      <section className="panel form-panel" aria-label="Backups">
        {error ? <p className="notice error">{error}</p> : <p className="hint">Loading…</p>}
      </section>
    );
  }

  if (status.kind === 'none') {
    return (
      <section className="panel form-panel" aria-label="Backups">
        <p style={{ margin: 0 }}>
          This Daymark makes no backups of its own. Set <code>DAYMARK_BACKUP_BUCKET</code> and its
          keys for a copy every night, or copy its data folder yourself:{' '}
          <a href={`${GUIDE}#scheduled-backups`} target="_blank" rel="noopener">
            how to back up
          </a>
          .
        </p>
      </section>
    );
  }

  const { last, lastGood } = status;
  return (
    <>
      <section className="panel form-panel" aria-label="Backups">
        <p style={{ margin: 0 }}>
          {status.kind === 'cloudflare'
            ? `Every night, a copy of the database and every photograph goes to a second bucket, kept for ${String(status.keepDays)} days. A deleted photograph stays in it for ${String(status.keepDays)} days.`
            : `Every night, a copy of the database and every photograph goes to the backup bucket; the newest ${String(status.keepDays)} are kept.`}
        </p>
        {last ? (
          last.ok ? (
            <p className="hint" style={{ margin: 0 }} role="status">
              Last backup {when(last.at)}
              {last.databaseBytes !== undefined && ` · database ${size(last.databaseBytes)}`}
              {last.photographs !== undefined && ` · ${String(last.photographs)} photograph files`}
              {last.restored ? ` · ${String(last.restored)} put back` : ''}
              {last.pending
                ? ` · ${String(last.pending)} more to copy, which goes on in a few minutes`
                : ''}
            </p>
          ) : (
            <p className="notice error" role="status">
              The backup at {when(last.at)} failed: {last.error}.
              {lastGood ? ` The last one that worked was ${when(lastGood)}.` : ''}
            </p>
          )
        ) : (
          <p className="hint" style={{ margin: 0 }}>
            No backup yet; the first is made tonight.
          </p>
        )}
        {error && <p className="notice error">{error}</p>}
        <div>
          <button
            className="btn btn-quiet"
            type="button"
            disabled={busy || status.running}
            onClick={() => void backUp()}
          >
            {busy || status.running ? 'Backing up…' : 'Back up now'}
          </button>
        </div>
      </section>
      {status.lastRestore && !going && (
        <section className="panel form-panel" aria-label="Undo going back">
          <h2 className="rows-title">Undo going back</h2>
          <p style={{ margin: 0 }}>
            On {when(status.lastRestore.madeAt)} this Daymark went back to{' '}
            {when(status.lastRestore.to)}. Undoing it brings back everything as it was just before.
          </p>
          <form
            className="stacked"
            onSubmit={(e) => undo(e, status.lastRestore?.madeAt ?? Date.now())}
          >
            <div className="field-group">
              <label className="lbl" htmlFor="undo-word">
                Type <strong>restore</strong> to undo it
              </label>
              <input
                id="undo-word"
                className="field"
                autoComplete="off"
                value={undoWord}
                onChange={(e) => setUndoWord(e.target.value)}
              />
            </div>
            <button
              className="btn btn-danger"
              type="submit"
              disabled={busy || undoWord !== 'restore'}
            >
              Undo going back
            </button>
          </form>
        </section>
      )}
      {status.restoreDays !== null && (
        <section className="panel form-panel" aria-label="Go back to an earlier time">
          <h2 className="rows-title">Go back to an earlier time</h2>
          <p style={{ margin: 0 }}>
            The whole Daymark returns to how it was then: every account, deck, moment and setting.
            Whatever changed since is undone, for everyone. A copy of the database as it is now is
            saved first, and you can undo it here afterwards. Choose a time in the last{' '}
            {String(status.restoreDays)} days, after your own account was made.
          </p>
          {going ? (
            <p className="notice" role="status">
              Going back to {when(Date.parse(going))}. This page reloads in a moment.
            </p>
          ) : (
            <form className="stacked" onSubmit={(e) => void restore(e)}>
              <div className="field-group">
                <label className="lbl" htmlFor="restore-at">
                  Date and time, on this device’s clock
                </label>
                <input
                  id="restore-at"
                  className="field"
                  type="datetime-local"
                  value={at}
                  min={localValue(Date.now() - status.restoreDays * 86_400_000)}
                  max={localValue(Date.now())}
                  onChange={(e) => setAt(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="lbl" htmlFor="restore-word">
                  Type <strong>restore</strong> to go back
                </label>
                <input
                  id="restore-word"
                  className="field"
                  autoComplete="off"
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                />
              </div>
              <button
                className="btn btn-danger"
                type="submit"
                disabled={busy || word !== 'restore'}
              >
                Go back to this time
              </button>
            </form>
          )}
        </section>
      )}
    </>
  );
}
