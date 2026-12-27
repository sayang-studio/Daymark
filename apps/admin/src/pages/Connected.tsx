// Where the verified way back to the Android app ends when the browser kept it (M49): Android
// hasn't confirmed the address, or the app isn't on this device. Someone taps on from here.
import { useEffect, useState } from 'react';

import { connectUrl, readAnswer } from '../connect';
import { navigate } from '../router';
import { SignInShell } from './SignIn';

export function Connected() {
  const [answer] = useState(() => readAnswer(location.hash));
  // The code leaves the address bar and what Back returns to; the page keeps it while it is open.
  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname);
  }, []);
  return (
    <SignInShell>
      <div className="field-group" style={{ gap: 10 }}>
        <h1>Back to the app</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }} role="status">
          {answer
            ? 'You’re signed in. Open the Daymark app to finish, within five minutes. Nothing happens? The app isn’t on this device.'
            : 'This sign-in is over. Open the Daymark app and sign in again from there.'}
        </p>
      </div>
      {answer && (
        <a className="btn btn-primary btn-wide btn-tall" href={connectUrl(answer)}>
          Open the app
        </a>
      )}
      <button
        type="button"
        className="btn btn-quiet btn-wide"
        onClick={() => {
          navigate('/', true);
        }}
      >
        Stay on the web
      </button>
    </SignInShell>
  );
}
