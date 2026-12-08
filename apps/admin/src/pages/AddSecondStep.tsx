// The sign-in step that asks for a passkey or an authenticator app when this Daymark requires one.
import { useState } from 'react';

import { addPasskey, passkeysWork } from '../passkeys';
import { AppMethod, passkeyError, useSignInMethods } from '../SignInPanel';
import { SignInShell } from './SignIn';

/**
 * Asked at sign-in when this Daymark wants more than a password and this person has no second
 * step yet (M31): a passkey, or an authenticator app. Nothing else opens until one is added, and
 * signing out always works.
 */
export function AddSecondStep({
  onDone,
  onSignOut,
}: {
  onDone: () => void;
  onSignOut: () => void;
}) {
  const { methods, error, reload } = useSignInMethods();
  const [app, setApp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const passkey = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await addPasskey();
      onDone();
    } catch (err) {
      setProblem(passkeyError(err));
      setBusy(false);
    }
  };

  // A passkey is already there: the password alone adds nothing (the server refuses), so the way
  // on is to sign in with it.
  if (methods && methods.passkeys.length > 0) {
    return (
      <SignInShell>
        <div className="field-group" style={{ gap: 10 }}>
          <h1>Sign in with your passkey</h1>
          <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
            This Daymark asks for more than a password, and your account has a passkey. Sign out,
            then choose “Sign in with a passkey”. Lost it? Ask an admin for a password link.
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-wide btn-tall" onClick={onSignOut}>
          Sign out
        </button>
      </SignInShell>
    );
  }

  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>Add a second step</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
          This Daymark asks you to sign in with more than a password. Choose one; it takes a minute.
        </p>
      </div>
      {(error ?? problem) && (
        <p className="notice error" role="alert">
          {error ?? problem}
        </p>
      )}
      {!app && passkeysWork() && (
        <div className="step-choice">
          <strong>A passkey</strong>
          <span className="hint">
            Your fingerprint, face or screen lock on this device or your phone. Next time, sign in
            with it instead of your password.
          </span>
          <button
            type="button"
            className="btn btn-primary btn-wide btn-tall"
            disabled={busy}
            onClick={() => void passkey()}
          >
            Add a passkey
          </button>
        </div>
      )}
      {methods && (
        <div className="step-choice">
          {app ? (
            <AppMethod
              methods={methods}
              startNow
              onChanged={() => {
                // Turned on: the recovery codes are saved and the session may go on.
                reload();
                onDone();
              }}
            />
          ) : (
            <>
              <strong>A code from an authenticator app</strong>
              <span className="hint">
                After your password, type the 6-digit code an app on your phone shows. You also get
                ten recovery codes.
              </span>
              <button
                type="button"
                className="btn btn-quiet btn-wide btn-tall"
                onClick={() => setApp(true)}
              >
                Set up an app
              </button>
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className="linkish"
        style={{ alignSelf: 'flex-start' }}
        onClick={onSignOut}
      >
        Sign out
      </button>
    </SignInShell>
  );
}
