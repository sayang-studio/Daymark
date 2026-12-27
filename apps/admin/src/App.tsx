// The management app's shell: who is signed in, and which screen each address under /app opens.
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';

import { ApiError, api, type Instance, type Me } from './api';
import { askedToSignIn, rememberPage, takePage } from './come-back';
import { forgetConnect, pendingConnect } from './connect';
import { Dashboard } from './pages/Dashboard';
import {
  APP_SIGN_IN,
  GUESTBOOK_SIGN_IN,
  GUEST_PHOTOS_SIGN_IN,
  REPORT_SIGN_IN,
} from './pages/report-words';
import { SignIn } from './pages/SignIn';
import { currentPath, navigate, usePath } from './router';

// The dashboard and sign-in come with the app; every other screen is its own chunk, loaded when
// it opens (M19), so a phone starts on less.
const Account = lazy(() => import('./pages/Account').then((m) => ({ default: m.Account })));
const ConnectApp = lazy(() =>
  import('./pages/ConnectApp').then((m) => ({ default: m.ConnectApp })),
);
const Connected = lazy(() => import('./pages/Connected').then((m) => ({ default: m.Connected })));
const Editor = lazy(() => import('./pages/Editor').then((m) => ({ default: m.Editor })));
const FirstDeck = lazy(() => import('./pages/FirstDeck').then((m) => ({ default: m.FirstDeck })));
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const GuestPhotos = lazy(() =>
  import('./pages/GuestPhotos').then((m) => ({ default: m.GuestPhotos })),
);
const Report = lazy(() => import('./pages/Report').then((m) => ({ default: m.Report })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const AddSecondStep = lazy(() =>
  import('./pages/AddSecondStep').then((m) => ({ default: m.AddSecondStep })),
);
const AcceptInvite = lazy(() =>
  import('./pages/Welcome').then((m) => ({ default: m.AcceptInvite })),
);
const ForgotPassword = lazy(() =>
  import('./pages/Welcome').then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import('./pages/Welcome').then((m) => ({ default: m.ResetPassword })),
);

const loading = <p className="loading">Loading…</p>;

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out'; instance: Instance }
  | { kind: 'signed-in'; instance: Instance; me: Me }
  | { kind: 'error'; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const path = usePath();

  const load = useCallback(async () => {
    try {
      const instance = await api.instance();
      try {
        const me = await api.me();
        const back = takePage(currentPath(), Date.now());
        if (back) navigate(back, true);
        setState({ kind: 'signed-in', instance, me });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          askedToSignIn(currentPath());
          setState({ kind: 'signed-out', instance });
        } else throw error;
      }
    } catch (error) {
      setState({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Daymark can’t be reached.',
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The way back to the Android app that a browser kept (M49): whoever is signed in, or no one.
  if (path === '/connected') {
    return (
      <Suspense fallback={loading}>
        <Connected />
      </Suspense>
    );
  }
  if (state.kind === 'loading') return <p className="loading">Loading…</p>;
  if (state.kind === 'error') {
    return (
      <main className="page">
        <p className="notice error" role="alert">
          {state.message}
        </p>
      </main>
    );
  }
  // Links from an invitation or a password mail open whether or not someone is signed in here.
  const invite = /^\/invite\/([^/]+)$/.exec(path);
  if (invite?.[1]) {
    return (
      <Suspense fallback={loading}>
        <AcceptInvite
          token={invite[1]}
          me={state.kind === 'signed-in' ? state.me : null}
          onSignedIn={() => void load()}
        />
      </Suspense>
    );
  }
  if (path === '/reset-password') {
    return (
      <Suspense fallback={loading}>
        <ResetPassword
          token={new URLSearchParams(location.search).get('token') ?? ''}
          onDone={() => {
            setNotice('Your new password is saved. Sign in with it.');
            void load();
          }}
        />
      </Suspense>
    );
  }
  // A deck's report link (M38) asks a visitor to sign in first, then opens the report form.
  const reporting = /^\/report\/([^/]+)$/.exec(path)?.[1];
  // A guest book's sign-in link (M32) comes back to the deck, or its moment,
  // once someone is signed in.
  const greeting = /^\/guestbook\/([^/]+(?:\/[^/]+)?)$/.exec(path)?.[1];
  // One who still owes a second step adds it first, below: the deck would call them signed out.
  if (greeting && state.kind === 'signed-in' && !state.me.secondStepNeeded) {
    location.replace(`/d/${greeting}`);
    return loading;
  }
  // Adding photos to a moment (M33): signed in, on the management app's own page.
  const adding = /^\/guest-photos\/([^/]+)\/([^/]+)$/.exec(path);
  // Signing in to the Android app (M49): the sign-in may go by a provider or a mailed link and
  // come back to the dashboard or the first-deck page, so the request is remembered on the way.
  const connect = pendingConnect(path, location.search, Date.now(), state.kind === 'signed-in');
  if (state.kind === 'signed-out') {
    if (path === '/forgot-password' && state.instance.mail) {
      return (
        <Suspense fallback={loading}>
          <ForgotPassword />
        </Suspense>
      );
    }
    return (
      <SignIn
        instance={state.instance}
        notice={notice}
        heading={
          reporting
            ? REPORT_SIGN_IN
            : greeting
              ? GUESTBOOK_SIGN_IN
              : adding
                ? GUEST_PHOTOS_SIGN_IN
                : connect
                  ? APP_SIGN_IN
                  : null
        }
        onLeaving={() => rememberPage(path, Date.now())}
        onSignedIn={() => void load()}
      />
    );
  }

  const signOut = async () => {
    await api.signOut().catch(() => undefined);
    navigate('/', true);
    await load();
  };
  // This Daymark asks for a second step and this session has none yet (M31): add one first.
  if (state.me.secondStepNeeded) {
    return (
      <Suspense fallback={loading}>
        <div id="live" className="live" aria-live="polite" />
        <AddSecondStep onDone={() => void load()} onSignOut={() => void signOut()} />
      </Suspense>
    );
  }
  if (connect) {
    return (
      <Suspense fallback={loading}>
        <ConnectApp
          me={state.me}
          request={connect}
          verifiedOrigin={state.instance.appLinks ? state.instance.baseUrl : null}
          onSignOut={() => {
            void api
              .signOut()
              .catch(() => undefined)
              .then(load);
          }}
          onCancel={() => {
            forgetConnect();
            navigate('/', true);
          }}
        />
      </Suspense>
    );
  }
  const settings = /^\/settings(?:\/([^/]*))?$/.exec(path);
  const editing = /^\/decks\/([^/]+)$/.exec(path);
  return (
    <>
      <div id="live" className="live" aria-live="polite" />
      <Suspense fallback={loading}>
        {editing?.[1] ? (
          <Editor
            deckId={editing[1]}
            me={state.me}
            origin={state.instance.baseUrl}
            single={state.instance.mode === 'single-owner'}
            photoProviders={state.instance.photos}
            video={state.instance.video}
            key={editing[1]}
          />
        ) : adding?.[1] && adding[2] ? (
          <GuestPhotos
            deckRef={decodeURIComponent(adding[1])}
            momentId={decodeURIComponent(adding[2])}
          />
        ) : reporting ? (
          <Report
            deckRef={decodeURIComponent(reporting)}
            greeting={new URLSearchParams(location.search).get('greeting')}
          />
        ) : path === '/start' ? (
          <FirstDeck />
        ) : path === '/library' && state.me.role === 'admin' ? (
          <Library me={state.me} onSignOut={() => void signOut()} />
        ) : path === '/account' ? (
          <Account
            me={state.me}
            instance={state.instance}
            onChanged={() => void load()}
            onSignOut={() => void signOut()}
          />
        ) : settings && state.me.role === 'admin' ? (
          <Settings
            me={state.me}
            instance={state.instance}
            part={settings[1]}
            onSignOut={() => void signOut()}
          />
        ) : (
          <Dashboard
            key={path === '/archive' ? 'archive' : 'decks'}
            me={state.me}
            origin={state.instance.baseUrl}
            single={state.instance.mode === 'single-owner'}
            archive={path === '/archive'}
            guestBooks={state.instance.guestBooks}
            guestPhotos={state.instance.guestPhotos}
            photoProviders={state.instance.photos}
            video={state.instance.video}
            onSignOut={() => void signOut()}
          />
        )}
      </Suspense>
    </>
  );
}
