import { useCallback, useEffect, useState } from 'react';

import { ApiError, api, type Instance, type Me } from './api';
import { Dashboard } from './pages/Dashboard';
import { Editor } from './pages/Editor';
import { Library } from './pages/Library';
import { Settings } from './pages/Settings';
import { SignIn } from './pages/SignIn';
import { navigate, usePath } from './router';

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out'; instance: Instance }
  | { kind: 'signed-in'; instance: Instance; me: Me }
  | { kind: 'error'; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const path = usePath();

  const load = useCallback(async () => {
    try {
      const instance = await api.instance();
      try {
        const me = await api.me();
        setState({ kind: 'signed-in', instance, me });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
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
  if (state.kind === 'signed-out') {
    return <SignIn instance={state.instance} onSignedIn={() => void load()} />;
  }

  const signOut = async () => {
    await api.signOut().catch(() => undefined);
    navigate('/', true);
    await load();
  };
  const editing = /^\/decks\/([^/]+)$/.exec(path);
  return (
    <>
      <div id="live" className="live" aria-live="polite" />
      {editing?.[1] ? (
        <Editor deckId={editing[1]} origin={state.instance.baseUrl} key={editing[1]} />
      ) : path === '/library' && state.me.role === 'admin' ? (
        <Library me={state.me} onSignOut={() => void signOut()} />
      ) : path === '/settings' && state.me.role === 'admin' ? (
        <Settings me={state.me} instance={state.instance} onSignOut={() => void signOut()} />
      ) : (
        <Dashboard me={state.me} origin={state.instance.baseUrl} onSignOut={() => void signOut()} />
      )}
    </>
  );
}
