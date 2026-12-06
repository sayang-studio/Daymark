// Import (M39): choose a calendar file, a birthday list, contacts or a calendar link; review the
// moments found with a checkbox each; add the ticked ones to a deck or a new one. Nothing is saved
// before “Add”.
import {
  markDuplicates,
  type ImportCandidate,
  type ImportKind,
  type MemberDeck,
} from '@daymark/core';
import { useMemo, useRef, useState, type FormEvent } from 'react';

import { api } from './api';
import { HERE } from './deck-info';
import {
  DECK_ROOM,
  MAX_FILE_BYTES,
  dayFirst,
  deckNameFor,
  fileKind,
  shownHeadline,
  shownTime,
  startTicked,
} from './import-choice';
import { Dialog, Icon } from './ui';

type Found = {
  kind: ImportKind;
  fileName: string | null;
  candidates: ImportCandidate[];
  skipped: number;
};

const NEW_DECK = '';

export function ImportDialog({
  decks,
  deck,
  onClose,
  onDeckFile,
  onDone,
}: {
  /** The decks the moments may go into; ignored when `deck` is given. */
  decks: readonly MemberDeck[];
  /** The deck being edited: the moments go there. */
  deck?: MemberDeck;
  onClose: () => void;
  /** A Daymark deck (.zip) was chosen: the dashboard imports it as before. */
  onDeckFile?: (file: File) => void;
  onDone: (deckId: string, added: number) => void;
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const now = useMemo(() => Date.now(), []);

  const read = async (kind: ImportKind | 'link', text: string, fileName: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const source = kind === 'link' ? { kind, url: text } : { kind, text };
      const preview = await api.readImport({ source, timeZone: HERE, dayFirst: dayFirst() });
      if (preview.candidates.length === 0) {
        setError(
          kind === 'csv' || kind === 'vcf'
            ? 'No birthdays found there. A CSV needs a name and a birthday on each line.'
            : 'No events with a date found there.',
        );
      } else {
        setFound({ kind: kind === 'link' ? 'ics' : kind, fileName, ...preview });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t read that.');
    } finally {
      setBusy(false);
    }
  };

  const chooseFile = async (file: File) => {
    const kind = fileKind(file.name);
    if (kind === 'deck') {
      if (onDeckFile) {
        onDeckFile(file);
        onClose();
      } else {
        setError('A Daymark deck (.zip) is imported from the dashboard, as a deck of its own.');
      }
      return;
    }
    if (!kind) {
      setError('Choose a calendar (.ics), a list of birthdays (.csv) or contacts (.vcf).');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is too large to import; 2 MB is the most.');
      return;
    }
    await read(kind, await file.text(), file.name);
  };

  const readLink = (e: FormEvent) => {
    e.preventDefault();
    if (!link.trim()) {
      setError('Paste a calendar link first.');
      return;
    }
    void read('link', link.trim(), null);
  };

  return (
    <Dialog label="Import moments" onClose={onClose} wide>
      {found ? (
        <Review
          found={found}
          decks={decks}
          deck={deck}
          now={now}
          onBack={() => setFound(null)}
          onClose={onClose}
          onDone={onDone}
        />
      ) : (
        <div className="dialog-body">
          <h2>Import moments</h2>
          <p className="muted" style={{ margin: 0 }}>
            Bring in what you already wrote down: events from a calendar, or birthdays from a list
            or your contacts. You choose which ones before anything is added.
          </p>
          <input
            ref={fileInput}
            type="file"
            accept={`.ics,.csv,.vcf,text/calendar,text/csv,text/vcard${onDeckFile ? ',.zip,application/zip' : ''}`}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void chooseFile(file);
            }}
          />
          <div className="import-choose">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="upload" />
              {busy ? 'Reading…' : 'Choose a file'}
            </button>
            <span className="hint">
              A calendar (.ics), birthdays (.csv) or contacts (.vcf)
              {onDeckFile ? ', or a Daymark deck (.zip)' : ''}
            </span>
          </div>
          <form className="import-link" onSubmit={readLink} noValidate>
            <label className="lbl" htmlFor="import-link">
              Or read a calendar link once
            </label>
            <div className="url-row">
              <input
                id="import-link"
                className="field"
                type="url"
                inputMode="url"
                placeholder="https:// or webcal://"
                value={link}
                aria-describedby="import-link-hint"
                onChange={(e) => setLink(e.target.value)}
              />
              <button type="submit" className="btn btn-quiet" disabled={busy}>
                Read
              </button>
            </div>
            <span className="hint" id="import-link-hint">
              Daymark reads it now and doesn’t keep watching it. Google Calendar calls it the
              “secret address in iCal format”.
            </span>
          </form>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Review({
  found,
  decks,
  deck,
  now,
  onBack,
  onClose,
  onDone,
}: {
  found: Found;
  decks: readonly MemberDeck[];
  deck: MemberDeck | undefined;
  now: number;
  onBack: () => void;
  onClose: () => void;
  onDone: (deckId: string, added: number) => void;
}) {
  const targets = useMemo(
    () => (deck ? [deck] : decks.filter((d) => d.membership.role !== 'viewer')),
    [deck, decks],
  );
  const [target, setTarget] = useState<string>(deck?.id ?? NEW_DECK);
  const [name, setName] = useState(() => deckNameFor(found.kind, found.fileName));
  const into = targets.find((d) => d.id === target) ?? null;
  // Duplicates depend on the deck chosen, so they are marked here, as the choice changes.
  const candidates = useMemo(
    () => (into ? markDuplicates(found.candidates, into.events) : found.candidates),
    [found.candidates, into],
  );
  const [ticked, setTicked] = useState(() => startTicked(candidates));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const room = DECK_ROOM - (into?.events.length ?? 0);
  const count = candidates.filter((c) => ticked.has(c.key)).length;
  const tooMany = count > room;

  const changeTarget = (id: string) => {
    setTarget(id);
    const next = targets.find((d) => d.id === id);
    setTicked(startTicked(next ? markDuplicates(found.candidates, next.events) : found.candidates));
  };
  const toggle = (key: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!into && !name.trim()) {
      setError('Name the new deck.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const events = candidates
        .filter((c) => ticked.has(c.key))
        .map(({ localDateTime, timeZone, headline, eyebrow, repeat }) => ({
          localDateTime,
          timeZone,
          headline,
          eyebrow,
          repeat,
        }));
      const done = await api.saveImport(
        into ? { deck: into.id, events } : { name: name.trim(), events },
      );
      onDone(done.deck, done.added);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t add the moments.');
      setBusy(false);
    }
  };

  const total = candidates.length;
  return (
    <form onSubmit={(e) => void save(e)} noValidate>
      <h2>Choose what to bring in</h2>
      <p className="muted" style={{ margin: 0 }}>
        {total} {total === 1 ? 'moment' : 'moments'} found
        {found.skipped > 0
          ? ` · ${String(found.skipped)} left out without a date Daymark could read`
          : ''}
        . Past ones and those already in the deck start unticked.
      </p>
      {!deck && (
        <div className="field-group">
          <label className="lbl" htmlFor="import-into">
            Add to
          </label>
          <select
            id="import-into"
            className="field"
            value={target}
            onChange={(e) => changeTarget(e.target.value)}
          >
            <option value={NEW_DECK}>A new deck</option>
            {targets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!into && (
        <div className="field-group">
          <label className="lbl" htmlFor="import-name">
            Name of the new deck
          </label>
          <input
            id="import-name"
            className="field serif-field"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      )}
      <fieldset className="import-list">
        <legend className="lbl">
          Moments · {count} of {total} chosen
        </legend>
        <div className="actions" style={{ gap: 4 }}>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => setTicked(new Set(candidates.map((c) => c.key)))}
          >
            Choose all
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setTicked(new Set())}>
            Choose none
          </button>
        </div>
        <ul>
          {candidates.map((c) => (
            <li key={c.key} className={c.past || c.duplicate ? 'import-row quiet' : 'import-row'}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={ticked.has(c.key)}
                  onChange={(e) => toggle(c.key, e.target.checked)}
                />
                <span className="import-what">
                  <strong>{shownHeadline(c, now)}</strong>
                  <span>
                    {shownTime(c, now)}
                    {c.repeat ? ` · every ${c.repeat.every}` : ''} · {c.timeZone}
                    {c.eyebrow ? ` · ${c.eyebrow}` : ''}
                  </span>
                  {(c.duplicate || c.past || c.note) && (
                    <span className="import-flags">
                      {c.duplicate && <span className="chip lock">Already in this deck</span>}
                      {c.past && <span className="chip off">Past</span>}
                      {c.note && <span className="import-note">{c.note}</span>}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {tooMany && (
        <p className="notice error" role="alert">
          A deck holds {DECK_ROOM} moments;{' '}
          {into
            ? `${into.name} has room for ${String(room)} more`
            : `choose ${String(DECK_ROOM)} or fewer`}
          .
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn btn-quiet" onClick={onBack}>
          Back
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || count === 0 || tooMany}>
          {busy ? 'Adding…' : `Add ${String(count)} ${count === 1 ? 'moment' : 'moments'}`}
        </button>
      </div>
    </form>
  );
}
