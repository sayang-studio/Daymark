// The step that takes a finished sign-in back to the Android app (M49). It always asks: a link
// alone must never sign someone's account in to an app on their phone.
import { useState } from 'react';

import { api, type Me } from '../api';
import { connectUrl, forgetConnect, verifiedConnectUrl, type ConnectRequest } from '../connect';
import { SignInShell } from './SignIn';

export function ConnectApp({
  me,
  request,
  verifiedOrigin,
  onSignOut,
  onCancel,
}: {
  me: Me;
  request: ConnectRequest;
  /** This server's address when it vouches for the app; null where only the app's scheme works. */
  verifiedOrigin: string | null;
  onSignOut: () => void;
  onCancel: () => void;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const { code } = await api.appCode(request.challenge);
      const answer = { code, state: request.state };
      const url =
        request.link && verifiedOrigin
          ? verifiedConnectUrl(verifiedOrigin, answer)
          : connectUrl(answer);
      forgetConnect();
      setLink(url);
      location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t sign the app in.');
    }
    setBusy(false);
  };

  if (link) {
    return (
      <SignInShell>
        <div className="field-group" style={{ gap: 10 }}>
          <h1>Back to the app</h1>
          <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }} role="status">
            You’re signed in. If the Daymark app didn’t open by itself, open it here.
          </p>
        </div>
        <a className="btn btn-primary btn-wide btn-tall" href={link}>
          Open the app
        </a>
        <button type="button" className="btn btn-quiet btn-wide" onClick={onCancel}>
          Stay on the web
        </button>
      </SignInShell>
    );
  }
  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>Sign in to the app</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
          The Daymark app on this phone will see and change your decks as <strong>{me.name}</strong>{' '}
          ({me.email}). Go on only if you just opened this from the app.
        </p>
      </div>
      {error && (
        <p className="notice error" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      <button
        type="button"
        className="btn btn-primary btn-wide btn-tall"
        disabled={busy}
        onClick={() => void open()}
      >
        Continue in the app
      </button>
      <button type="button" className="btn btn-quiet btn-wide" disabled={busy} onClick={onSignOut}>
        Use another account
      </button>
      <button type="button" className="btn btn-quiet btn-wide" disabled={busy} onClick={onCancel}>
        Stay on the web
      </button>
    </SignInShell>
  );
}
