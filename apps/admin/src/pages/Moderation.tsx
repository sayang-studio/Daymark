// The settings screen's moderation panels (M38): the admins' queue of reported decks, the decks
// an admin holds, the daily summary, and the quotas each person may keep.
import {
  REPORT_REASONS,
  deckPath,
  type HeldDeck,
  type InstanceSettings,
  type Quotas,
  type ReportAction,
  type ReportGroup,
  type ReportReason,
} from '@daymark/core';
import { useCallback, useEffect, useState } from 'react';

import { ApiError, api, type ReportQueue } from '../api';
import { Dialog, Switch, announce } from '../ui';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

const WHEN = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (iso: string) => WHEN.format(new Date(iso));
const day = (iso: string) => DAY.format(new Date(iso));

const people = (n: number) => `${String(n)} ${n === 1 ? 'person' : 'people'}`;
const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

const ACCESS: Record<ReportGroup['deck']['access'], string> = {
  private: 'private',
  link: 'shared by link',
  password: 'shared with a password',
};

function ReportCard({
  group,
  self,
  onAct,
}: {
  group: ReportGroup;
  self: string;
  onAct: (action: ReportAction) => void;
}) {
  const { deck } = group;
  const reasons = Object.entries(group.reasons) as [ReportReason, number][];
  const maker = firstName(deck.maker.name);
  const chips = (
    <div className="chips">
      {reasons.map(([reason, n]) => (
        <span className="chip lock" key={reason}>
          {REPORT_REASONS[reason]} · {n}
        </span>
      ))}
    </div>
  );
  const notes = group.notes.map((n) => (
    <blockquote className="report-note" key={`${n.by}-${n.at}`}>
      “{n.note}” — {n.by}
    </blockquote>
  ));
  // A greeting in a deck's guest book (M32): hide it, or disable its writer.
  if (group.kind === 'greeting') {
    const writer = group.greeting?.author;
    return (
      <article className="report-card" aria-label={`Greeting in ${deck.name}`}>
        <div className="field-group" style={{ gap: 4 }}>
          <h3>
            Greeting {writer ? `by ${writer.name}` : '(deleted)'} in{' '}
            <a href={deckPath(deck.ref)} target="_blank" rel="noreferrer">
              {deck.name}
            </a>
          </h3>
          <span className="hint">
            {group.greeting?.status === 'hidden' ? 'Hidden · ' : ''}reported by{' '}
            {people(group.count)}, last {when(group.lastAt)}
          </span>
        </div>
        {group.greeting && <p className="greeting-text">“{group.greeting.text}”</p>}
        {chips}
        {notes}
        <div className="actions">
          <button type="button" className="btn btn-quiet" onClick={() => onAct('dismiss')}>
            Dismiss
          </button>
          {group.greeting && group.greeting.status !== 'hidden' && (
            <button type="button" className="btn btn-danger" onClick={() => onAct('hide')}>
              Hide the greeting
            </button>
          )}
          {writer && writer.id !== self && !writer.disabled && (
            <button type="button" className="btn btn-danger" onClick={() => onAct('ban')}>
              Disable {firstName(writer.name)}’s account
            </button>
          )}
        </div>
      </article>
    );
  }
  return (
    <article className="report-card" aria-label={deck.name}>
      <div className="field-group" style={{ gap: 4 }}>
        <h3>
          <a href={deckPath(deck.ref)} target="_blank" rel="noreferrer">
            {deck.name}
          </a>
        </h3>
        <span className="hint">
          Deck by {deck.maker.name} · {deck.inSearch ? 'in search results' : ACCESS[deck.access]}
          {!deck.enabled && ' · off for visitors'} · reported by {people(group.count)}, last{' '}
          {when(group.lastAt)}
        </span>
      </div>
      {chips}
      {notes}
      <div className="actions">
        <button type="button" className="btn btn-quiet" onClick={() => onAct('dismiss')}>
          Dismiss
        </button>
        {deck.inSearch && (
          <button type="button" className="btn btn-quiet" onClick={() => onAct('unlist')}>
            Take out of search results
          </button>
        )}
        <button type="button" className="btn btn-danger" onClick={() => onAct('disable')}>
          Disable the deck
        </button>
        {deck.maker.id !== self && !deck.maker.disabled && (
          <button type="button" className="btn btn-danger" onClick={() => onAct('ban')}>
            Disable {maker}’s account
          </button>
        )}
      </div>
    </article>
  );
}

/** Whose account a report's ban disables: a greeting's writer (M32), or a deck's maker. */
const banned = (group: ReportGroup) =>
  (group.kind === 'greeting' ? group.greeting?.author : null) ?? group.deck.maker;

function BanDialog({
  group,
  onClose,
  onConfirm,
}: {
  group: ReportGroup;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const maker = banned(group);
  const first = firstName(maker.name);
  return (
    <Dialog label={`Disable ${maker.name}`} onClose={onClose}>
      <div className="dialog-body">
        <h2>Disable {maker.name}?</h2>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
          {first} is signed out everywhere and can’t sign in, their decks answer visitors like
          missing ones and their greetings no longer show. Nothing is deleted: enable {first} again
          in People.
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>
            Disable the account
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function HeldRow({ deck, onRelease }: { deck: HeldDeck; onRelease: () => void }) {
  return (
    <li className="held-row">
      <span className="field-group" style={{ gap: 2 }}>
        <span className="lbl">{deck.name}</span>
        <span className="hint">
          {deck.action === 'disabled' ? 'Disabled for visitors' : 'Out of search results'} on{' '}
          {day(deck.at)}
          {deck.reasons.length > 0 && ` · ${deck.reasons.map((r) => REPORT_REASONS[r]).join(', ')}`}
        </span>
      </span>
      <button type="button" className="btn btn-quiet" onClick={onRelease}>
        Show it again
      </button>
    </li>
  );
}

/** Reported decks and what admins did about them. */
export function Reports({ me, email }: { me: string; email: string }) {
  const [queue, setQueue] = useState<ReportQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banning, setBanning] = useState<ReportGroup | null>(null);

  const load = useCallback(
    () => api.reports().then(setQueue, (err: unknown) => setError(message(err, 'Couldn’t load.'))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (group: ReportGroup, action: ReportAction) => {
    setError(null);
    try {
      await api.actOnReport(
        group.kind === 'greeting' ? 'greeting' : 'deck',
        group.targetId,
        action,
      );
      announce(
        {
          dismiss: 'Reports dismissed',
          unlist: 'Taken out of search results',
          disable: 'Deck disabled for visitors',
          hide: 'Greeting hidden',
          ban: `${banned(group).name} disabled`,
        }[action],
      );
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'last-admin'
          ? 'Daymark needs at least one admin.'
          : message(err, 'Couldn’t do that.'),
      );
    }
    await load();
  };

  const release = async (deck: HeldDeck) => {
    setError(null);
    try {
      await api.releaseDeck(deck.id);
      announce(`${deck.name} is shared again`);
    } catch (err) {
      setError(message(err, 'Couldn’t do that.'));
    }
    await load();
  };

  const summary = async (on: boolean) => {
    if (!queue) return;
    setQueue({ ...queue, summary: on });
    try {
      const saved = await api.setReportSummary(on);
      setQueue((q) => q && { ...q, summary: saved.summary });
      announce('Saved');
    } catch (err) {
      setError(message(err, 'Couldn’t save.'));
      await load();
    }
  };

  const open = queue?.open.length ?? 0;
  return (
    <section className="panel form-panel" aria-label="Reports" id="reports">
      <div className="field-group" style={{ gap: 4 }}>
        <h2 className="with-chip">
          Reports {open > 0 && <span className="chip lock">{open} open</span>}
        </h2>
        <span className="hint">
          Decks and greetings people with an account reported. Owners are told what you hide, never
          who reported it.
        </span>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {queue === null ? (
        !error && <p className="loading">Loading the reports…</p>
      ) : (
        <>
          <div className="setting">
            <div>
              <span className="setting-title">Mail me a daily summary</span>
              <span className="hint">
                {queue.mail
                  ? `Once a day, when there are new reports, to ${email}.`
                  : 'Daymark can’t send mail here: set up SMTP or Email Sending first.'}
              </span>
            </div>
            <Switch
              on={queue.summary}
              label="Mail me a daily summary"
              disabled={!queue.mail}
              onChange={(on) => void summary(on)}
            />
          </div>
          {open === 0 ? (
            <p className="hint" style={{ margin: 0 }}>
              No open reports.
            </p>
          ) : (
            queue.open.map((g) => (
              <ReportCard
                key={`${g.kind}-${g.targetId}`}
                group={g}
                self={me}
                onAct={(action) => (action === 'ban' ? setBanning(g) : void act(g, action))}
              />
            ))
          )}
          {queue.held.length > 0 && (
            <div className="field-group">
              <h3>Hidden by an admin</h3>
              <ul className="held-list">
                {queue.held.map((d) => (
                  <HeldRow key={d.id} deck={d} onRelease={() => void release(d)} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {banning && (
        <BanDialog
          group={banning}
          onClose={() => setBanning(null)}
          onConfirm={() => {
            const g = banning;
            setBanning(null);
            void act(g, 'ban');
          }}
        />
      )}
    </section>
  );
}

const QUOTA_FIELDS: [keyof Quotas, string][] = [
  ['storageMb', 'Storage per person (MB)'],
  ['decks', 'Decks'],
  ['photos', 'Photographs'],
  ['videos', 'Videos'],
];

/** What each person may keep; an empty field is no limit. */
export function QuotaSettings({
  quotas,
  onSave,
}: {
  quotas: InstanceSettings['quotas'];
  onSave: (quotas: Quotas) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<keyof Quotas, string>>(() => text(quotas));
  useEffect(() => setDraft(text(quotas)), [quotas]);
  const parsed = Object.fromEntries(
    QUOTA_FIELDS.map(([key]) => {
      const v = draft[key].trim();
      return [key, v === '' ? null : Number(v)];
    }),
  ) as Quotas;
  const invalid = Object.values(parsed).some((v) => v !== null && (!Number.isInteger(v) || v < 0));
  const changed = QUOTA_FIELDS.some(([key]) => parsed[key] !== quotas[key]);
  return (
    <section className="panel form-panel" aria-label="Quotas">
      <div className="field-group" style={{ gap: 4 }}>
        <h2>Quotas</h2>
        <span className="hint">
          What each person may keep here. Leave a field empty for no limit. Admins have none.
        </span>
      </div>
      <form
        className="form-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) void onSave(parsed);
        }}
      >
        <div className="cols">
          {QUOTA_FIELDS.map(([key, label]) => (
            <div className="field-group" key={key}>
              <label className="lbl" htmlFor={`quota-${key}`}>
                {label}
              </label>
              <input
                className="field"
                id={`quota-${key}`}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                placeholder="No limit"
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        {invalid && (
          <p className="notice error" role="alert">
            Use whole numbers, or leave a field empty.
          </p>
        )}
        <div>
          <button type="submit" className="btn btn-primary" disabled={!changed || invalid}>
            Save quotas
          </button>
        </div>
      </form>
    </section>
  );
}

function text(q: Quotas): Record<keyof Quotas, string> {
  return {
    storageMb: q.storageMb === null ? '' : String(q.storageMb),
    decks: q.decks === null ? '' : String(q.decks),
    photos: q.photos === null ? '' : String(q.photos),
    videos: q.videos === null ? '' : String(q.videos),
  };
}
