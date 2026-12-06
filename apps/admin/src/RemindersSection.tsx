// A member's own reminders (M24): in deck settings for every moment, and in the editor for one
// moment. Each change saves at once, apart from the deck settings form around it.
import type { DeckReminders, MemberReminders, ReminderOffset } from '@daymark/core';
import { DEFAULT_REMINDER_TIME, REMINDER_OFFSETS } from '@daymark/core/reminders';
import { useEffect, useState } from 'react';

import { api } from './api';
import { canNotify, subscribeThisDevice, thisDeviceEndpoint } from './push';
import { announce } from './ui';

const SHORT: Record<ReminderOffset, string> = {
  month: 'A month',
  week: 'A week',
  day: 'A day',
  today: 'On the day',
};

// Deck settings tell the moment panel beside them that the deck's reminders changed.
const CHANGED = 'daymark:reminders-changed';

const ordered = (list: Iterable<ReminderOffset>) => {
  const set = new Set(list);
  return REMINDER_OFFSETS.filter((o) => set.has(o));
};

function Chips({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: readonly ReminderOffset[];
  disabled?: boolean;
  onChange: (next: ReminderOffset[]) => void;
}) {
  return (
    <fieldset className="reminder-chips" disabled={disabled}>
      <legend className="lbl">{label}</legend>
      <div className="reminder-chip-row">
        {REMINDER_OFFSETS.map((o) => {
          const on = value.includes(o);
          return (
            <label key={o} className={`reminder-chip${on ? ' on' : ''}`}>
              <input
                type="checkbox"
                checked={on}
                onChange={() =>
                  onChange(ordered(on ? value.filter((v) => v !== o) : [...value, o]))
                }
              />{' '}
              {SHORT[o]}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Deck settings: “Your reminders” before every moment, at a time, by mail and this device. */
export function RemindersSection({ deckId }: { deckId: string }) {
  const [state, setState] = useState<MemberReminders | null | undefined>(undefined);
  const [prefs, setPrefs] = useState<DeckReminders>({
    offsets: [],
    time: DEFAULT_REMINDER_TIME,
    mail: true,
    push: false,
  });
  const [here, setHere] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.reminders(deckId).then(
      (r) => {
        setState(r);
        if (r.deck) setPrefs(r.deck);
        else setPrefs((p) => ({ ...p, mail: r.email !== null }));
      },
      () => setState(null),
    );
    void thisDeviceEndpoint().then(setHere, () => setHere(null));
  }, [deckId]);

  const save = async (next: DeckReminders) => {
    setPrefs(next);
    setBusy(true);
    setError(null);
    try {
      setState(await api.setReminders(deckId, next));
      window.dispatchEvent(new Event(CHANGED));
      announce(next.offsets.length ? 'Reminders saved' : 'Reminders off');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save.');
    }
    setBusy(false);
  };

  const turnOnHere = async () => {
    if (!state) return;
    setBusy(true);
    setError(null);
    try {
      const sub = await subscribeThisDevice(state.publicKey);
      await api.addPushDevice(sub);
      setHere(sub.endpoint ?? null);
      setState({ ...state, devices: state.devices + 1 });
      setBusy(false);
      await save({ ...prefs, push: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t turn on notifications.');
      setBusy(false);
    }
  };

  const stopHere = async () => {
    if (!here || !state) return;
    setBusy(true);
    try {
      await api.removePushDevice(here);
      setState({ ...state, devices: Math.max(0, state.devices - 1) });
      setHere(null);
      announce('This device gets no more notifications');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t stop.');
    }
    setBusy(false);
  };

  if (!state) return null;
  const others = state.devices - (here ? 1 : 0);
  return (
    <div className="field-group reminders" role="group" aria-labelledby="deck-reminders">
      <h3 className="lbl" id="deck-reminders" style={{ margin: 0 }}>
        Your reminders
      </h3>
      <span className="hint">Only for you. Every member chooses their own.</span>
      <Chips
        label="Before every moment"
        value={prefs.offsets}
        disabled={busy}
        onChange={(offsets) => void save({ ...prefs, offsets })}
      />
      <div className="reminder-time">
        <label className="lbl" htmlFor="reminder-time">
          At
        </label>
        <input
          className="field"
          id="reminder-time"
          type="time"
          value={prefs.time}
          disabled={busy}
          onChange={(e) => setPrefs({ ...prefs, time: e.target.value })}
          onBlur={() => {
            if (/^\d\d:\d\d$/.test(prefs.time) && prefs.time !== state.deck?.time) void save(prefs);
          }}
        />
        <span className="hint">in each moment’s time zone</span>
      </div>
      <fieldset className="reminder-ways" disabled={busy}>
        <legend className="lbl">Send them</legend>
        {state.email !== null && (
          <label className="check">
            <input
              type="checkbox"
              checked={prefs.mail}
              onChange={(e) => void save({ ...prefs, mail: e.target.checked })}
            />
            By email to {state.email}
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={prefs.push}
            onChange={(e) => {
              if (e.target.checked && !here && canNotify()) void turnOnHere();
              else void save({ ...prefs, push: e.target.checked });
            }}
          />
          As a notification on your devices
        </label>
        <p className="hint reminder-devices">
          {!canNotify()
            ? 'This browser can’t show notifications.'
            : here
              ? `On here${others > 0 ? `, and on ${String(others)} other ${others === 1 ? 'device' : 'devices'}` : ''}. `
              : state.devices > 0
                ? `On ${String(state.devices)} ${state.devices === 1 ? 'device' : 'devices'}, not this one. `
                : 'No device yet. '}
          {canNotify() &&
            (here ? (
              <button type="button" className="link-button" onClick={() => void stopHere()}>
                Stop on this device
              </button>
            ) : (
              <button type="button" className="link-button" onClick={() => void turnOnHere()}>
                Turn on here
              </button>
            ))}
        </p>
      </fieldset>
      {prefs.offsets.length > 0 &&
        !(prefs.mail && state.email !== null) &&
        !(prefs.push && state.devices > 0) && (
          // Chosen reminders with no way to arrive would otherwise pass in silence (M46).
          <p className="hint reminder-unreachable" role="status">
            {state.email === null
              ? 'These reminders can’t reach you yet: this Daymark sends no email, so turn on notifications on a device.'
              : 'These reminders can’t reach you yet: choose email, or turn on notifications on a device.'}
          </p>
        )}
      {state.visitors !== null && (
        <p className="hint reminder-visitors">
          {state.visitors === 0
            ? 'No visitors get reminders for this deck by its link.'
            : `${String(state.visitors)} ${state.visitors === 1 ? 'visitor gets' : 'visitors get'} reminders for this deck by its link.`}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type Mode = 'deck' | 'own' | 'never';

/** The editor: “Remind me of this moment”, like the deck, its own choice, or never. */
export function MomentReminders({ deckId, eventId }: { deckId: string; eventId: string }) {
  const [state, setState] = useState<MemberReminders | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => api.reminders(deckId).then(setState, () => setState(null));
    void load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [deckId]);

  if (!state) return null;
  const own = state.moments[eventId];
  const mode: Mode = own === undefined ? 'deck' : own.length === 0 ? 'never' : 'own';
  const set = async (offsets: ReminderOffset[] | null) => {
    setError(null);
    // Show the choice at once; the server's answer replaces it.
    const moments = Object.fromEntries(
      Object.entries(state.moments).filter(([id]) => id !== eventId),
    );
    if (offsets !== null) moments[eventId] = offsets;
    setState({ ...state, moments });
    try {
      setState(await api.setMomentReminders(deckId, eventId, offsets));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save.');
    }
  };
  const choose = (next: Mode) => {
    if (next === mode) return;
    if (next === 'deck') void set(null);
    else if (next === 'never') void set([]);
    else void set(state.deck?.offsets.length ? state.deck.offsets : ['week', 'day']);
  };
  const deck = state.deck;
  const ways = deck
    ? [deck.mail && state.email ? 'by email' : null, deck.push ? 'on your devices' : null]
        .filter(Boolean)
        .join(' and ')
    : 'by email and on your devices';
  const like = deck?.offsets.length
    ? `Like the deck: ${deck.offsets.map((o) => SHORT[o].toLowerCase()).join(', ')} before, at ${deck.time}.`
    : 'The deck has no reminders for you; choose them in deck settings, or here for this moment.';
  // A group, not a labelled section: a region here crashed Firefox's page under axe.
  return (
    <div className="field-group moment-reminders" role="group" aria-labelledby="moment-reminders">
      <h3 className="lbl" id="moment-reminders" style={{ margin: 0 }}>
        Remind me of this moment
      </h3>
      <div className="seg" role="group" aria-label="Reminders for this moment">
        {(
          [
            ['deck', 'Like the deck'],
            ['own', 'Choose'],
            ['never', 'Never'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => choose(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'own' && own && (
        <Chips
          label="When"
          value={own}
          onChange={(offsets) => void set(offsets.length ? offsets : [])}
        />
      )}
      <p className="hint" style={{ margin: 0 }}>
        {mode === 'deck'
          ? like
          : mode === 'never'
            ? 'No reminders of this moment for you.'
            : `At ${deck?.time ?? DEFAULT_REMINDER_TIME} in the moment’s time zone${ways ? `, ${ways}` : ''}.`}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
