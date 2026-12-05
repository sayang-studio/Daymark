// The day itself (M34): a moment's programme, edited next to the moment. Items keep a draft here,
// so a new row may stay untitled while it is typed; only named items with a time are saved.
import {
  MAX_PROGRAMME,
  PROGRAMME_FROM,
  type DeckEvent,
  type EventPatch,
  type ProgrammeItemRule,
} from '@daymark/core';
import { useEffect, useRef, useState } from 'react';

import { Icon, announce } from './ui';

type Draft = {
  id: string;
  time: string;
  title: string;
  place: string;
  text: string;
  remind: boolean;
};

const draftOf = (item: ProgrammeItemRule): Draft => ({
  id: item.id,
  time: item.time,
  title: item.title,
  place: item.place ?? '',
  text: item.text ?? '',
  remind: item.remind ?? false,
});

/** `12 June 2027`, for a `YYYY-MM-DDTHH:mm` time. */
const dayName = (local: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(Date.parse(`${local.slice(0, 10)}T00:00:00Z`));

/** A programme as text with its keys in order, to tell a save's echo from someone else's change. */
const canon = (value: unknown): string =>
  JSON.stringify(value ?? null, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** A short id for a new item; it only has to differ from the moment's other items. */
const newItemId = () => crypto.randomUUID().slice(0, 8);

/** The time a new item starts at: an hour after the last, or the moment's own time. */
function nextTime(items: Draft[], fallback: string): string {
  const last = items.at(-1)?.time;
  if (!last) return fallback;
  const [h, m] = last.split(':').map(Number);
  return `${String(Math.min(23, (h ?? 0) + 1)).padStart(2, '0')}:${String(m ?? 0).padStart(2, '0')}`;
}

export function ProgrammePanel({
  event,
  onChange,
}: {
  event: DeckEvent;
  onChange: (patch: EventPatch) => void;
}) {
  const [items, setItems] = useState<Draft[]>(() => (event.programme?.items ?? []).map(draftOf));
  const [from, setFrom] = useState(event.programme?.from ?? PROGRAMME_FROM);
  // What this panel last saved: a programme that differs came from elsewhere (an undo, another
  // tab's save), so the drafts start again from it.
  const stored = canon(event.programme);
  const sent = useRef(stored);
  useEffect(() => {
    if (stored === sent.current) return;
    sent.current = stored;
    setItems((event.programme?.items ?? []).map(draftOf));
    setFrom(event.programme?.from ?? PROGRAMME_FROM);
    // `stored` stands for event.programme, so it is the only dependency.
  }, [stored]);
  // A new item's title takes the focus, so adding one is one click and typing.
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (added) document.getElementById(`item-title-${added}`)?.focus();
  }, [added]);

  const save = (nextItems: Draft[], nextFrom: string) => {
    setItems(nextItems);
    setFrom(nextFrom);
    const ready = nextItems.filter((item) => item.title.trim() && item.time);
    if (ready.length === 0) {
      sent.current = canon(null);
      if (event.programme) onChange({ programme: null });
      return;
    }
    const programme = {
      ...(nextFrom && nextFrom !== PROGRAMME_FROM ? { from: nextFrom } : {}),
      items: ready.map((item) => ({
        id: item.id,
        time: item.time,
        title: item.title.trim(),
        ...(item.place.trim() ? { place: item.place.trim() } : {}),
        ...(item.text.trim() ? { text: item.text.trim() } : {}),
        ...(item.remind ? { remind: true } : {}),
      })),
    };
    sent.current = canon(programme);
    onChange({ programme });
  };
  const edit = (id: string, patch: Partial<Draft>) =>
    save(
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      from,
    );
  const add = () => {
    const time = nextTime(items, event.localDateTime.slice(11, 16));
    const id = newItemId();
    setItems([...items, { id, time, title: '', place: '', text: '', remind: false }]);
    setAdded(id);
  };
  const remove = (item: Draft) => {
    save(
      items.filter((i) => i.id !== item.id),
      from,
    );
    announce(item.title ? `${item.title} removed` : 'Item removed');
  };

  return (
    <div className="panel form-panel" aria-labelledby={`programme-${event.id}`}>
      <div className="panel-head">
        <div>
          <h2 id={`programme-${event.id}`}>The day itself</h2>
          <span className="hint">
            On the day, the deck shows what happens when, with “now” and “next”, instead of the
            countdown.
          </span>
        </div>
      </div>
      {items.length > 0 && (
        <>
          <div className="field-group programme-from">
            <label className="lbl" htmlFor={`programme-from-${event.id}`}>
              Show the programme from
            </label>
            <input
              className="field"
              id={`programme-from-${event.id}`}
              type="time"
              value={from}
              onChange={(e) => save(items, e.target.value || PROGRAMME_FROM)}
            />
            <span className="hint">
              {event.repeat ? 'On each of its days' : `On ${dayName(event.localDateTime)}`}, in{' '}
              {event.timeZone}. Before then it counts down as usual.
            </span>
          </div>
          <ol className="programme-items">
            {items.map((item, i) => {
              const n = i + 1;
              const name = item.title.trim() || `item ${String(n)}`;
              return (
                <li key={item.id} className="programme-item">
                  <div className="programme-row">
                    <div className="field-group programme-time">
                      <label className="lbl" htmlFor={`item-time-${item.id}`}>
                        <span className="sr-only">Item {n}: </span>Time
                      </label>
                      <input
                        className="field"
                        id={`item-time-${item.id}`}
                        type="time"
                        value={item.time}
                        onChange={(e) => edit(item.id, { time: e.target.value })}
                      />
                    </div>
                    <div className="field-group programme-title">
                      <label className="lbl" htmlFor={`item-title-${item.id}`}>
                        <span className="sr-only">Item {n}: </span>What happens
                      </label>
                      <input
                        className="field"
                        id={`item-title-${item.id}`}
                        maxLength={80}
                        placeholder="Ceremony"
                        value={item.title}
                        onChange={(e) => edit(item.id, { title: e.target.value })}
                      />
                    </div>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove ${name}`}
                      onClick={() => remove(item)}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                  <div className="cols">
                    <div className="field-group">
                      <label className="lbl" htmlFor={`item-place-${item.id}`}>
                        <span className="sr-only">Item {n}: </span>Where (optional)
                      </label>
                      <input
                        className="field"
                        id={`item-place-${item.id}`}
                        maxLength={80}
                        placeholder="Linden Chapel"
                        value={item.place}
                        onChange={(e) => edit(item.id, { place: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label className="lbl" htmlFor={`item-text-${item.id}`}>
                        <span className="sr-only">Item {n}: </span>A line of text (optional)
                      </label>
                      <input
                        className="field"
                        id={`item-text-${item.id}`}
                        maxLength={200}
                        value={item.text}
                        onChange={(e) => edit(item.id, { text: e.target.value })}
                      />
                    </div>
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={item.remind}
                      onChange={(e) => edit(item.id, { remind: e.target.checked })}
                    />
                    <span className="sr-only">Item {n}: </span>Remind people a quarter of an hour
                    before
                  </label>
                </li>
              );
            })}
          </ol>
          <p className="hint" style={{ margin: 0 }}>
            Shown in time order. People who chose to be reminded “On the day” hear of the items
            ticked above.
          </p>
        </>
      )}
      <div>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={add}
          disabled={items.length >= MAX_PROGRAMME}
        >
          <Icon name="plus" /> {items.length === 0 ? 'Add a programme' : 'Add an item'}
        </button>
      </div>
    </div>
  );
}
