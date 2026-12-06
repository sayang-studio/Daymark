// Reporting a deck (M38) or a greeting in its guest book (M32): a signed-in person tells the
// admins what is wrong with it. One report per person per item; nobody learns who sent it.
import {
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  ReportReasonSchema,
  deckPath,
  type ReportReason,
} from '@daymark/core';
import { useEffect, useState, type FormEvent } from 'react';

import { ApiError, api, type ReportTarget } from '../api';
import { SignInShell } from './SignIn';

const REASONS = ReportReasonSchema.options;

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | { kind: 'form'; target: ReportTarget }
  | { kind: 'done'; target: ReportTarget; already: boolean };

export function Report({
  deckRef,
  greeting = null,
}: {
  deckRef: string;
  greeting?: string | null;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (greeting ? api.greetingReportTarget(greeting) : api.reportTarget(deckRef)).then(
      (target) =>
        setState(
          target.reported ? { kind: 'done', target, already: true } : { kind: 'form', target },
        ),
      (err: unknown) =>
        setState(
          err instanceof ApiError && err.status === 404
            ? { kind: 'missing' }
            : {
                kind: 'error',
                message: err instanceof Error ? err.message : 'Couldn’t load the deck.',
              },
        ),
    );
  }, [deckRef, greeting]);
  const what = greeting ? 'greeting' : 'deck';

  const back = deckPath(deckRef);
  const backLink = (
    <a className="btn btn-quiet" href={back}>
      Back to the deck
    </a>
  );

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (state.kind !== 'form') return;
    if (!reason) {
      setError('Choose what is wrong with it.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.report({
        kind: greeting ? 'greeting' : 'deck',
        target: greeting ?? state.target.ref,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setState({ kind: 'done', target: state.target, already: false });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reported') {
        setState({ kind: 'done', target: state.target, already: true });
      } else {
        setError(err instanceof Error ? err.message : 'Couldn’t send the report.');
        setBusy(false);
      }
    }
  };

  let body;
  if (state.kind === 'loading') {
    body = <p className="loading">Loading…</p>;
  } else if (state.kind === 'missing' || state.kind === 'error') {
    body = (
      <>
        <h1>
          {state.kind === 'missing' ? `This ${what} can’t be reported` : 'Something went wrong'}
        </h1>
        <p className="notice error" role="alert">
          {state.kind === 'missing'
            ? 'It isn’t here any more, or it isn’t shared with visitors.'
            : state.message}
        </p>
      </>
    );
  } else if (state.kind === 'done') {
    body = (
      <>
        <h1>{state.already ? `You reported this ${what} already` : 'Thank you'}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16 }} role="status">
          {state.already
            ? `Each person reports a ${what} once. An admin will look at it.`
            : `Your report is with the admins of this Daymark. Nothing changes for the ${what} until one of them looks at it.`}
        </p>
        <div>{backLink}</div>
      </>
    );
  } else if (state.target.member) {
    body = (
      <>
        <h1>This is one of your decks</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16 }}>
          You’re a member of “{state.target.name}”:{' '}
          {greeting
            ? 'hide the greeting in the editor instead of reporting it.'
            : 'change it in Daymark instead of reporting it.'}
        </p>
        <div>
          <a className="btn btn-primary" href="/app/">
            Open your decks
          </a>
        </div>
      </>
    );
  } else {
    body = (
      <form className="form-col" onSubmit={(e) => void send(e)} noValidate>
        <div className="field-group" style={{ gap: 8 }}>
          {state.target.greeting ? (
            <>
              <h1>Report a greeting</h1>
              <blockquote className="report-note" style={{ margin: 0 }}>
                “{state.target.greeting.text}” — {state.target.greeting.name}, in “
                {state.target.name}”
              </blockquote>
              <p className="muted" style={{ margin: 0, fontSize: 16 }}>
                An admin of this Daymark looks at it. Nobody is told who reported it.
              </p>
            </>
          ) : (
            <>
              <h1>Report “{state.target.name}”</h1>
              <p className="muted" style={{ margin: 0, fontSize: 16 }}>
                An admin of this Daymark looks at it. The deck’s owners are told what an admin
                hides, never who reported it.
              </p>
            </>
          )}
        </div>
        <fieldset className="radios">
          <legend>What is wrong with it?</legend>
          {REASONS.map((r) => (
            <label className="radio" key={r}>
              <input
                type="radio"
                name="reason"
                value={r}
                checked={reason === r}
                onChange={() => setReason(r)}
              />
              <span>{REPORT_REASONS[r]}</span>
            </label>
          ))}
        </fieldset>
        <div className="field-group">
          <label className="lbl" htmlFor="report-note">
            A note for the admin (optional)
          </label>
          <textarea
            className="field"
            id="report-note"
            rows={4}
            maxLength={REPORT_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby="report-note-hint"
          />
          <span className="hint" id="report-note-hint">
            At most {REPORT_NOTE_MAX} characters.
          </span>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send report'}
          </button>
          {backLink}
        </div>
      </form>
    );
  }
  return <SignInShell>{body}</SignInShell>;
}
