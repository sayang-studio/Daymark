// The deck editor: a deck's moments, photographs and words, with its live preview.
import {
  COUNTDOWN_LAYOUTS,
  EventPatchSchema,
  RouteSchema,
  guestPhotosFor,
  byTime,
  isPast,
  occurrence,
  resolveTheme,
  themePreset,
  isLocalDateTime,
  longDate,
  type Deck,
  type MemberDeck,
  type CountdownLayout,
  type DeckEvent,
  type DeckGuestBook,
  type EventPatch,
  type ImageInput,
  type InstanceSettings,
  type PhotoProvider,
  type ThemeId,
} from '@daymark/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ApiError, api, type Me } from '../api';
import { savedUnheard, type Unanswered } from '../autosave';
import {
  defaultLocal,
  deckPath,
  HERE,
  joinLocal,
  momentStatus,
  placeOf,
  splitLocal,
  ZONES,
} from '../deck-info';
import {
  DeckSettings,
  ImportDialog,
  MembersDialog,
  Preview,
  PrintDialog,
  ShareDialog,
} from '../lazy';
import { FormFold } from '../FormFold';
import { MemoryPanel } from '../MemoryPanel';
import { ProgrammePanel } from '../ProgrammePanel';
import { mediaUrl } from '../media';
import { PhotoEditor, toInputs } from '../PhotoEditor';
import { ThemePicker, withTheme } from '../ThemePicker';
import { useReorder } from '../reorder';
import { Link, navigate } from '../router';
import { Dialog, Grip, Icon, PHONE, Photo, Switch, announce, useMedia } from '../ui';
import { MomentReminders } from '../RemindersSection';
import { GuestBookPanel, waitingByMoment } from '../GuestBookPanel';

type Save = 'saved' | 'saving' | 'error';
/** A save refused because someone else saved the moment first (M23): theirs, and what was mine. */
type Stale = { theirs: DeckEvent; mine: EventPatch };
type Errors = Partial<Record<string, string>>;

/** What the editor calls a countdown layout. */
const layoutName = (id: CountdownLayout): string =>
  COUNTDOWN_LAYOUTS.find((l) => l.id === id)?.name ?? id;

/** `12 June 2027 at 18:00`, for a time as a moment keeps it. */
const revealWords = (local: string): string =>
  `${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'long' }).format(Date.parse(`${local.slice(0, 10)}T00:00:00Z`))} at ${local.slice(11, 16)}`;

/** Applies a patch to an event the way the server will: `null` clears a field. */
function applyPatch(event: DeckEvent, patch: EventPatch): DeckEvent {
  const cleared = new Set(Object.keys(patch).filter((k) => patch[k as keyof EventPatch] === null));
  const next: Record<string, unknown> = Object.fromEntries(
    Object.entries({ ...event, ...patch }).filter(([key]) => !cleared.has(key)),
  );
  next.images = event.images;
  if (patch.images) {
    next.images = patch.images.map((image, i) => ({
      id: event.images[i]?.id ?? `new-${String(i)}`,
      ...image,
    }));
  }
  if (patch.memory) {
    next.memory = {
      ...patch.memory,
      images: patch.memory.images.map((image, i) => ({
        id: event.memory?.images[i]?.id ?? `new-memory-${String(i)}`,
        ...image,
      })),
    };
  }
  return next as DeckEvent;
}

/** `events` in the order of `order` (ids, or a deck whose events are in order); others last. */
function orderLike(events: DeckEvent[], order: string[] | Deck): DeckEvent[] {
  const ids = Array.isArray(order) ? order : order.events.map((e) => e.id);
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [...events].sort(
    (a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length),
  );
}

const MAX_IMAGES = 20;

const imagesInput = (event: DeckEvent) => toInputs(event.images);

/**
 * Saves edits a moment after the owner pauses. Requests run one at a time, in order; a patch
 * stays queued until the server has it, so a failed save is retried rather than lost. Each save
 * names the version it is based on (M23); one the server refuses as stale goes to `onStale`
 * instead, unsent, for the person to choose.
 */
function useAutosave(
  deckId: string,
  onSaved: (event: DeckEvent, queued: EventPatch) => void,
  versionOf: (id: string) => number | undefined,
  onStale: (id: string, stale: Stale) => void,
) {
  const versions = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, EventPatch>());
  const unanswered = useRef(new Map<string, Unanswered[]>());
  const timer = useRef<number | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const failed = useRef(false);
  const [status, setStatus] = useState<Save>('saved');

  const send = useCallback(async () => {
    while (pending.current.size > 0) {
      const [id, patch] = pending.current.entries().next().value as [string, EventPatch];
      pending.current.delete(id);
      const version = versions.current.get(id) ?? versionOf(id);
      try {
        const saved = await api.updateEvent(
          deckId,
          id,
          version === undefined ? patch : { ...patch, version },
        );
        if (saved.version !== undefined) versions.current.set(id, saved.version);
        unanswered.current.delete(id);
        onSaved(saved, pending.current.get(id) ?? {});
      } catch (err) {
        const theirs =
          err instanceof ApiError && err.code === 'stale'
            ? (err.body as { event?: DeckEvent } | null)?.event
            : undefined;
        const lost = unanswered.current.get(id) ?? [];
        if (theirs) unanswered.current.delete(id);
        if (theirs?.version !== undefined && savedUnheard(theirs, lost)) {
          // My own save, whose answer never came: send what is queued again on top of it.
          versions.current.set(id, theirs.version);
          pending.current.set(id, { ...patch, ...pending.current.get(id) });
          continue;
        }
        if (theirs) {
          // Nothing of mine reached the server: keep it, with anything typed since, for the choice.
          onStale(id, { theirs, mine: { ...patch, ...pending.current.get(id) } });
          pending.current.delete(id);
          continue;
        }
        // No answer, or a proxy's: the server may have saved it all the same.
        if (version !== undefined && !(err instanceof ApiError && err.status < 500)) {
          unanswered.current.set(id, [...lost, { version, patch }]);
        }
        // Put it back under anything typed since, which is newer.
        pending.current.set(id, { ...patch, ...pending.current.get(id) });
        failed.current = true;
        setStatus('error');
        throw err;
      }
    }
    failed.current = false;
    setStatus('saved');
  }, [deckId, onSaved, versionOf, onStale]);

  /** Sends everything queued; resolves once it is saved, rejects if it couldn't be. */
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const run = chain.current.catch(() => undefined).then(send);
    chain.current = run;
    return run;
  }, [send]);

  const queue = useCallback(
    (id: string, patch: EventPatch) => {
      pending.current.set(id, { ...pending.current.get(id), ...patch });
      if (!failed.current) setStatus('saving');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush().catch(() => undefined), 700);
    },
    [flush],
  );

  // Save on leaving the editor; warn if the tab closes before everything is saved.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.size > 0 || failed.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flush().catch(() => undefined);
    };
  }, [flush]);

  /** Bases the next save of a moment on `version`: after choosing theirs, or keeping mine. */
  const rebase = useCallback((id: string, version: number | undefined) => {
    if (version === undefined) versions.current.delete(id);
    else versions.current.set(id, version);
  }, []);

  /**
   * Runs `work`, which changes a moment on the server (approving a guest's photo, M33), between
   * saves: what is queued saves first, and nothing saves until `work` has the new version, so an
   * edit isn't sent on the old one and refused as someone else's change.
   */
  const between = useCallback(
    <T,>(work: () => Promise<T>): Promise<T> => {
      window.clearTimeout(timer.current);
      const run = chain.current
        .catch(() => undefined)
        .then(send)
        .catch(() => undefined)
        .then(work);
      chain.current = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    [send],
  );

  return { status, queue, flush, rebase, between };
}

/** “Someone else changed this moment” (M23): their version, and the two ways on. */
function StaleNotice({
  stale,
  now,
  onTheirs,
  onMine,
}: {
  stale: Stale;
  now: number;
  onTheirs: () => void;
  onMine: () => void;
}) {
  const { theirs } = stale;
  const photos = theirs.images.length;
  return (
    <div className="stale" role="alert">
      <strong>Someone else changed this moment</strong>
      <span>
        Your changes weren’t saved, so nothing was overwritten. This is their version now:
      </span>
      <div className="stale-theirs">
        <span className="serif">{theirs.headline}</span>
        <span className="muted">
          {longDate(occurrence(theirs, now).instant, theirs.timeZone)} · {theirs.timeZone} ·{' '}
          {photos === 1 ? '1 photograph' : `${String(photos)} photographs`}
        </span>
      </div>
      <div className="actions">
        <button className="btn btn-primary" onClick={onTheirs}>
          Use their version
        </button>
        <button className="btn btn-quiet" onClick={onMine}>
          Keep mine and save
        </button>
      </div>
    </div>
  );
}

/** What the editor says under Repeat: when it moves on, short months, and the count of years. */
function repeatHint(every: 'year' | 'month', date: string, counted: number | null): string {
  const day = Number(date.slice(8, 10));
  const short =
    every === 'month' && day > 28
      ? ` In months without the ${String(day)}${day === 31 ? 'st' : 'th'} it falls on their last day.`
      : every === 'year' && date.slice(5) === '02-29'
        ? ' In other years it falls on 28 February.'
        : '';
  const count =
    counted === null
      ? ''
      : ` Write {years} in the text to show ${String(counted)} for the next one.`;
  return `After the day, it counts to the next one.${short}${count}`;
}

function MomentForm({
  event,
  settings,
  photoProviders,
  videoOn,
  deckPhotos = false,
  inherited,
  inheritedTheme,
  onChange,
  onDuplicate,
  onDelete,
  onAddImages,
  stale,
  reminders,
  guestBook,
}: {
  event: DeckEvent;
  settings: InstanceSettings;
  /** The stale-save message (M23), shown above the form while it waits for a choice. */
  stale?: ReactNode;
  /** The member's own reminders of this moment (M24). */
  reminders?: ReactNode;
  /** The moment's guest book (M32), below its other panels. */
  guestBook?: ReactNode;
  /** Where photographs can be searched (M29): providers the server has keys for. */
  photoProviders: readonly PhotoProvider[];
  /** Whether the server prepares videos (M27); uploads must be on too. */
  videoOn: boolean;
  /** Whether the deck has photographs of its own (M44), shown behind a moment without any. */
  deckPhotos?: boolean;
  /** The countdown layout the moment gets from its deck (or the instance) when it picks none. */
  inherited: CountdownLayout;
  /** The theme the moment gets from its deck (or the instance) when it picks none. */
  inheritedTheme: ThemeId;
  onChange: (patch: EventPatch) => void;
  /** Appends to the moment's images as they are when the call lands, after an upload too. */
  onAddImages: (images: ImageInput[]) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [errors, setErrors] = useState<Errors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { date, time } = splitLocal(event.localDateTime);
  const [when, setWhen] = useState({ date, time });
  const [route, setRoute] = useState({
    on: !!event.route,
    from: event.route?.from ?? '',
    via: event.route?.via ?? '',
    to: event.route?.to ?? '',
  });
  const [reveal, setReveal] = useState(() => ({
    on: !!event.reveal,
    ...splitLocal(event.reveal?.localDateTime ?? event.localDateTime),
  }));
  const [startYear, setStartYear] = useState(String(event.repeat?.startYear ?? ''));

  /** Sends the fields that are valid; marks the rest. */
  const change = (patch: EventPatch) => {
    const parsed = EventPatchSchema.safeParse(patch);
    const touched = new Set(Object.keys(patch));
    const next: Errors = Object.fromEntries(
      Object.entries(errors).filter(([key]) => !touched.has(key)),
    );
    if (parsed.success) onChange(parsed.data);
    else for (const issue of parsed.error.issues) next[String(issue.path[0])] = issue.message;
    setErrors(next);
  };

  const setLocal = (d: string, t: string) => {
    setWhen({ date: d, time: t });
    const local = joinLocal(d, t);
    if (isLocalDateTime(local)) change({ localDateTime: local });
    else setErrors({ ...errors, localDateTime: 'Pick a date and a time' });
  };

  const setRepeat = (every: string, year: string) => {
    setStartYear(year);
    if (every !== 'year' && every !== 'month') {
      change({ repeat: null });
      return;
    }
    if (every === 'month' || !year.trim()) {
      change({ repeat: { every } });
      return;
    }
    const n = Number(year);
    if (Number.isInteger(n) && n >= 1 && n <= Number(when.date.slice(0, 4))) {
      change({ repeat: { every, startYear: n } });
    } else {
      setErrors({ ...errors, repeat: 'Use a year no later than the date, such as 1996' });
    }
  };
  const now = useMemo(() => Date.now(), [event]);
  const counted = event.repeat?.startYear === undefined ? null : occurrence(event, now).years;

  /** A surprise (M25): covered for visitors and viewers until a time in the moment's zone. */
  const setRevealField = (next: typeof reveal) => {
    setReveal(next);
    if (!next.on) {
      change({ reveal: null });
      return;
    }
    const local = joinLocal(next.date, next.time);
    if (isLocalDateTime(local)) {
      change({
        reveal: { localDateTime: local, timeZone: event.reveal?.timeZone ?? event.timeZone },
      });
    } else setErrors({ ...errors, reveal: 'Pick a date and a time for the reveal' });
  };

  const setRouteField = (next: typeof route) => {
    setRoute(next);
    if (!next.on) {
      change({ route: null });
      return;
    }
    const candidate = {
      from: next.from.trim(),
      to: next.to.trim(),
      ...(next.via.trim() ? { via: next.via.trim() } : {}),
    };
    const parsed = RouteSchema.safeParse(candidate);
    if (parsed.success) change({ route: parsed.data });
    else setErrors({ ...errors, route: 'Fill in where it starts and ends, such as AAL and LIS' });
  };

  const err = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${key}-error`}>
        {errors[key]}
      </p>
    ) : null;
  const invalid = (key: string) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${key}-error` } : {};
  const kenBurns = event.theme?.kenBurns ?? true;
  const phone = useMedia(PHONE);
  const items = event.programme?.items.length ?? 0;

  const folded = {
    theme: (
      <FormFold
        key="theme"
        icon="palette"
        title="Theme"
        value={
          event.theme?.preset
            ? themePreset(event.theme.preset).name
            : `The deck’s, ${themePreset(inheritedTheme).name}`
        }
      >
        <div className="panel form-panel">
          <ThemePicker
            name={`theme-${event.id}`}
            legend="Theme"
            hint="Colours and type for this moment; the rest of the deck keeps its own."
            value={event.theme?.preset ?? 'inherit'}
            inherited={inheritedTheme}
            inheritLabel="Deck’s theme"
            onChange={(choice) => change({ theme: withTheme(event.theme ?? {}, choice) })}
          />
        </div>
      </FormFold>
    ),
    countdown: (
      <FormFold
        key="countdown"
        icon="clock"
        title="Countdown"
        value={
          event.theme?.countdown
            ? layoutName(event.theme.countdown)
            : `The deck’s, ${layoutName(inherited).toLowerCase()}`
        }
      >
        <div className="panel form-panel">
          <fieldset className="radios">
            <legend>
              <h2 style={{ margin: 0 }}>Countdown</h2>
              <span className="hint">How the time left shows on the photograph.</span>
            </legend>
            {[
              {
                id: 'inherit',
                name: `The deck’s choice: ${layoutName(inherited)}`,
                hint: 'Follows the deck if its choice changes.',
              },
              ...COUNTDOWN_LAYOUTS,
            ].map((layout) => (
              <label className="radio" key={layout.id}>
                <input
                  type="radio"
                  name={`countdown-${event.id}`}
                  value={layout.id}
                  checked={(event.theme?.countdown ?? 'inherit') === layout.id}
                  onChange={() => {
                    const { countdown, ...rest } = event.theme ?? {};
                    void countdown;
                    change({
                      theme:
                        layout.id === 'inherit'
                          ? rest
                          : { ...rest, countdown: layout.id as CountdownLayout },
                    });
                  }}
                />
                <span>
                  {layout.name}
                  <small>{layout.hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </FormFold>
    ),
    route: (
      <FormFold
        key="route"
        icon="route"
        title="Travel route"
        value={
          !route.on
            ? 'None'
            : errors.route || !event.route
              ? 'Needs a start and an end'
              : `${event.route.from} to ${event.route.to}`
        }
      >
        <div className="panel form-panel">
          <div className="panel-head">
            <div>
              <h2>Travel route</h2>
              <span className="hint">Shows an animated flight arc under the countdown.</span>
            </div>
            <Switch
              on={route.on}
              label="Travel route"
              onChange={(on) => setRouteField({ ...route, on })}
            />
          </div>
          {route.on && (
            <>
              <div className="cols">
                {(['from', 'via', 'to'] as const).map((key) => (
                  <div className="field-group" key={key}>
                    <label className="lbl" htmlFor={`route-${key}`}>
                      {key === 'from' ? 'From' : key === 'via' ? 'Via (optional)' : 'To'}
                    </label>
                    <input
                      className="field"
                      id={`route-${key}`}
                      maxLength={24}
                      placeholder={key === 'from' ? 'AAL' : key === 'via' ? 'AMS' : 'LIS'}
                      value={route[key]}
                      onChange={(e) => setRouteField({ ...route, [key]: e.target.value })}
                      {...invalid('route')}
                    />
                  </div>
                ))}
              </div>
              {err('route')}
            </>
          )}
        </div>
      </FormFold>
    ),
    day: (
      <FormFold
        key="day"
        icon="list"
        title="The day itself"
        value={items === 0 ? 'No programme' : items === 1 ? 'One item' : `${String(items)} items`}
      >
        <ProgrammePanel event={event} onChange={change} />
      </FormFold>
    ),
    surprise: (
      <FormFold
        key="surprise"
        icon="gift"
        title="Keep it a surprise"
        value={
          !reveal.on
            ? 'Off'
            : errors.reveal || !event.reveal
              ? 'Needs a date and a time'
              : `Until ${revealWords(event.reveal.localDateTime)}`
        }
      >
        <div className="panel form-panel">
          <div className="panel-head">
            <div>
              <h2>Keep it a surprise</h2>
              <span className="hint">
                Visitors see a cover and a countdown to the reveal, not its photographs or words.
              </span>
            </div>
            <Switch
              on={reveal.on}
              label="Keep it a surprise"
              onChange={(on) => setRevealField({ ...reveal, on })}
            />
          </div>
          {reveal.on && (
            <>
              <div className="cols">
                <div className="field-group">
                  <label className="lbl" htmlFor="reveal-date">
                    Reveal on
                  </label>
                  <input
                    className="field"
                    id="reveal-date"
                    type="date"
                    value={reveal.date}
                    onChange={(e) => setRevealField({ ...reveal, date: e.target.value })}
                    {...invalid('reveal')}
                  />
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="reveal-time">
                    At
                  </label>
                  <input
                    className="field"
                    id="reveal-time"
                    type="time"
                    value={reveal.time}
                    onChange={(e) => setRevealField({ ...reveal, time: e.target.value })}
                    {...invalid('reveal')}
                  />
                </div>
              </div>
              {err('reveal')}
              <p className="hint" style={{ margin: 0 }}>
                In {event.reveal?.timeZone ?? event.timeZone}. Owners and editors see everything
                here and in the preview; the public page stays covered for everyone until then,
                viewers included.
              </p>
            </>
          )}
        </div>
      </FormFold>
    ),
  };
  // A phone lists what is changed most often first; a wide screen keeps the order it has.
  const order = phone
    ? (['theme', 'countdown', 'route', 'day', 'surprise'] as const)
    : (['route', 'surprise', 'day', 'theme', 'countdown'] as const);

  return (
    <section aria-label="Edit moment" className="form-col">
      {isPast(event, now) && (
        <FormFold
          icon="repeat"
          title="After the day"
          value={event.memory ? 'Shown as a memory' : 'Not a memory yet'}
          // Still an offer, not a setting: it is seen at once.
          startOpen={!event.memory}
        >
          <MemoryPanel event={event} settings={settings} now={now} onChange={change} />
        </FormFold>
      )}
      <div className="panel form-panel">
        {stale}
        <div className="panel-head">
          <h2>Moment details</h2>
          <div className="actions" style={{ gap: 4 }}>
            <button className="icon" aria-label="Duplicate moment" onClick={onDuplicate}>
              <Icon name="copy" />
            </button>
            {confirmDelete ? (
              <button className="btn btn-danger" onClick={onDelete}>
                Delete for good
              </button>
            ) : (
              <button
                className="icon"
                aria-label="Delete moment"
                onClick={() => setConfirmDelete(true)}
              >
                <Icon name="trash" />
              </button>
            )}
          </div>
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="eyebrow">
            Eyebrow
          </label>
          <input
            className="field"
            id="eyebrow"
            maxLength={80}
            placeholder="Aalborg · New Year’s Eve"
            defaultValue={event.eyebrow ?? ''}
            onChange={(e) => change({ eyebrow: e.target.value.trim() ? e.target.value : null })}
          />
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="headline">
            Headline
          </label>
          <input
            className="field serif-field"
            id="headline"
            maxLength={140}
            defaultValue={event.headline}
            onChange={(e) => change({ headline: e.target.value })}
            {...invalid('headline')}
          />
          {err('headline')}
        </div>
        <div className="cols when-cols">
          <div className="field-group">
            <label className="lbl" htmlFor="date">
              Date
            </label>
            <input
              className="field"
              id="date"
              type="date"
              value={when.date}
              onChange={(e) => setLocal(e.target.value, when.time)}
              {...invalid('localDateTime')}
            />
          </div>
          <div className="field-group">
            <label className="lbl" htmlFor="time">
              Time
            </label>
            <input
              className="field"
              id="time"
              type="time"
              value={when.time}
              onChange={(e) => setLocal(when.date, e.target.value)}
              {...invalid('localDateTime')}
            />
          </div>
          <div className="field-group when-zone">
            <label className="lbl" htmlFor="tz">
              Time zone
            </label>
            <select
              className="field"
              id="tz"
              value={event.timeZone}
              onChange={(e) => change({ timeZone: e.target.value })}
            >
              {(ZONES.includes(event.timeZone) ? ZONES : [event.timeZone, ...ZONES]).map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
        </div>
        {err('localDateTime')}
        <p className="hint" style={{ margin: '-6px 0 0' }}>
          Counts down to {when.time || '00:00'} in {placeOf(event.timeZone)}, wherever the viewer
          is.
        </p>
        <div className="cols">
          <div className="field-group">
            <label className="lbl" htmlFor="repeat">
              Repeat
            </label>
            <select
              className="field"
              id="repeat"
              value={event.repeat?.every ?? 'once'}
              onChange={(e) => setRepeat(e.target.value, startYear)}
              aria-describedby="repeat-hint"
            >
              <option value="once">Once</option>
              <option value="year">Every year</option>
              <option value="month">Every month</option>
            </select>
          </div>
          {event.repeat?.every === 'year' ? (
            <div className="field-group">
              <label className="lbl" htmlFor="start-year">
                Count years from (optional)
              </label>
              <input
                className="field"
                id="start-year"
                inputMode="numeric"
                maxLength={4}
                placeholder="1996"
                value={startYear}
                onChange={(e) => setRepeat('year', e.target.value.replace(/\D/g, ''))}
                {...invalid('repeat')}
              />
            </div>
          ) : null}
        </div>
        {err('repeat')}
        <p className="hint" id="repeat-hint" style={{ margin: '-6px 0 0' }}>
          {event.repeat
            ? repeatHint(event.repeat.every, when.date, counted)
            : 'Birthdays and anniversaries can come back every year.'}
        </p>
        {reminders}
        <div className="field-group">
          <label className="lbl" htmlFor="arrival">
            When it arrives, show
          </label>
          <input
            className="field serif-field"
            id="arrival"
            maxLength={140}
            placeholder="It’s here"
            defaultValue={event.arrivalText ?? ''}
            onChange={(e) => change({ arrivalText: e.target.value.trim() ? e.target.value : null })}
          />
        </div>
      </div>

      <div className="panel form-panel">
        <div className="panel-head">
          <div>
            <h2>Photographs</h2>
            <span className="hint">
              They cross-fade every few seconds{kenBurns ? ' with a slow drift' : ''}. Drag to
              reorder.
            </span>
          </div>
          <Switch
            on={kenBurns}
            label="Slow drift"
            onChange={(on) => change({ theme: { ...event.theme, kenBurns: on } })}
          />
        </div>
        <PhotoEditor
          images={event.images}
          settings={settings}
          photoProviders={photoProviders}
          videoOn={videoOn}
          empty={
            deckPhotos
              ? 'None of its own: the deck’s photographs show behind it.'
              : 'No photographs yet: the moment shows a warm gradient.'
          }
          listError={errors.images}
          room={{
            max: MAX_IMAGES,
            holds: `A moment holds at most ${String(MAX_IMAGES)} photographs`,
          }}
          onChange={(images) => change({ images })}
          onAdd={onAddImages}
        />
      </div>

      {order.map((part) => folded[part])}

      <div className="panel form-panel" style={{ padding: '20px 24px' }}>
        <div className="toggle-row">
          <div>
            <h2 style={{ fontSize: 16 }}>Show in deck</h2>
            <span className="hint">Hidden moments stay saved but are skipped when presenting.</span>
          </div>
          <Switch
            on={event.visible}
            label="Show in deck"
            onChange={(on) => change({ visible: on })}
          />
        </div>
      </div>
      {guestBook}
    </section>
  );
}

const TIPS_KEY = 'daymark.editor-tips';

/** Whether this browser has put the editor's first-visit tips away. */
function tipsSeen(): boolean {
  try {
    return localStorage.getItem(TIPS_KEY) === 'seen';
  } catch {
    return false;
  }
}

/** The editor's first visit (M18): three tips, put away for good with one button. */
function Tips({ onDone }: { onDone: () => void }) {
  return (
    <section className="panel tips" aria-label="Tips for the editor">
      <ul>
        <li>
          <Icon name="list" size={20} />
          <span>
            <strong>Order:</strong> moments sort by date. Untick “Keep in date order” to drag them.
          </span>
        </li>
        <li>
          <Icon name="phone" size={20} />
          <span>
            <strong>Preview:</strong> shows the moment you edit, as visitors will see it.
          </span>
        </li>
        <li>
          <Icon name="link" size={20} />
          <span>
            <strong>Sharing:</strong> the deck is private until you choose Share.
          </span>
        </li>
      </ul>
      <button
        className="btn btn-quiet"
        onClick={() => {
          try {
            localStorage.setItem(TIPS_KEY, 'seen');
          } catch {
            // Private browsing without storage: the tips go for this visit only.
          }
          onDone();
        }}
      >
        Got it
      </button>
    </section>
  );
}

export function Editor({
  deckId,
  me,
  origin,
  single = false,
  photoProviders = [],
  video = false,
}: {
  deckId: string;
  me: Me;
  origin: string;
  /** Single-owner mode: nobody else to share a deck with. */
  single?: boolean;
  photoProviders?: readonly PhotoProvider[];
  /** Whether the server prepares video backgrounds (M27). */
  video?: boolean;
}) {
  const [deck, setDeck] = useState<MemberDeck | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  // Saves someone else's save got ahead of (M23), by moment; and a count that remounts the form.
  const [stale, setStale] = useState<Record<string, Stale>>({});
  const [formRev, setFormRev] = useState(0);
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  // The guest book's queue (M32); null for viewers, who can't see it.
  const [guestBook, setGuestBook] = useState<DeckGuestBook | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // While the server makes a new moment, no form is shown, so typing can't land in the last one.
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingSettings, setEditingSettings] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [printing, setPrinting] = useState(false);
  // On a phone (M19): the moment list as a sheet, and the preview full screen.
  const phone = useMedia(PHONE);
  const [listing, setListing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [showTips, setShowTips] = useState(() => !tipsSeen());
  // Arriving from the first-deck guide (`?new`): say the deck is ready and show its preview.
  const [arrived] = useState(() => new URLSearchParams(location.search).has('new'));
  const now = useMemo(() => Date.now(), [deck]);

  useEffect(() => {
    if (!arrived) return;
    history.replaceState(null, '', location.pathname);
  }, [arrived]);
  const loaded = deck !== null && settings !== null;
  useEffect(() => {
    if (!arrived || !loaded) return;
    const preview = document.querySelector('.preview');
    if (preview && preview.getBoundingClientRect().top > window.innerHeight * 0.6) {
      preview.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
  }, [arrived, loaded]);

  useEffect(() => {
    Promise.all([api.deck(deckId), api.settings()]).then(
      ([d, s]) => {
        setDeck(d);
        setSettings(s);
        setSelectedId(d.events[0]?.id ?? null);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : 'Couldn’t load the deck.'),
    );
    api.guestBook(deckId).then(setGuestBook, () => setGuestBook(null));
  }, [deckId]);

  // The server's answer only replaces images and an album's, which gain ids; text the owner keeps
  // typing stays, and so do images changed again since the request went out.
  const onSaved = useCallback((saved: DeckEvent, queued: EventPatch) => {
    setDeck((d) =>
      d
        ? {
            ...d,
            events: d.events.map((e) =>
              e.id === saved.id
                ? {
                    ...e,
                    ...(queued.images === undefined ? { images: saved.images } : {}),
                    ...(queued.memory === undefined && e.memory && saved.memory
                      ? { memory: { ...e.memory, images: saved.memory.images } }
                      : {}),
                  }
                : e,
            ),
          }
        : d,
    );
  }, []);
  const latest = useRef(deck);
  latest.current = deck;
  const versionOf = useCallback(
    (id: string) => latest.current?.events.find((e) => e.id === id)?.version,
    [],
  );
  const onStale = useCallback((id: string, found: Stale) => {
    setStale((all) => ({
      ...all,
      [id]: { theirs: found.theirs, mine: { ...all[id]?.mine, ...found.mine } },
    }));
    announce('Someone else changed this moment. Your changes weren’t saved.');
  }, []);
  const save = useAutosave(deckId, onSaved, versionOf, onStale);
  const resolveStale = (id: string, keep: 'theirs' | 'mine') => {
    const found = stale[id];
    if (!found) return;
    setStale(({ [id]: _done, ...rest }) => (void _done, rest));
    save.rebase(id, found.theirs.version);
    if (keep === 'theirs') {
      setDeck((d) =>
        d ? { ...d, events: d.events.map((e) => (e.id === id ? found.theirs : e)) } : d,
      );
      setFormRev((n) => n + 1);
      announce('Their version is in the form');
    } else {
      save.queue(id, found.mine);
    }
  };
  /**
   * After a guest's photo is approved (M33): the server added it to the moment. Take only the new
   * photographs and version, so an edit typed but not yet saved stays, and saves on that version.
   */
  const refreshMoment = (id: string) =>
    api.deck(deckId).then(
      (d) => {
        const fresh = d.events.find((e) => e.id === id);
        if (!fresh) return;
        save.rebase(id, fresh.version);
        setDeck((current) =>
          current
            ? {
                ...current,
                events: current.events.map((e) =>
                  e.id === id ? { ...e, images: fresh.images, version: fresh.version } : e,
                ),
              }
            : current,
        );
        setFormRev((n) => n + 1);
      },
      () => setError('Couldn’t load the moment’s photographs. Reload the page.'),
    );
  const orderChain = useRef<Promise<void>>(Promise.resolve());

  const editEvent = (id: string, patch: EventPatch) => {
    setDeck((d) =>
      d ? { ...d, events: d.events.map((e) => (e.id === id ? applyPatch(e, patch) : e)) } : d,
    );
    // While theirs waits for a choice, my edits gather beside it rather than going out.
    if (stale[id]) {
      setStale((all) => {
        const found = all[id];
        return found ? { ...all, [id]: { ...found, mine: { ...found.mine, ...patch } } } : all;
      });
      return;
    }
    save.queue(id, patch);
  };

  // Uploads finish after other edits; they append to the moment as it is by then.
  const addImages = (id: string, added: ImageInput[]) => {
    const event = latest.current?.events.find((e) => e.id === id);
    if (!event) return;
    const next = [...imagesInput(event), ...added];
    if (next.length > MAX_IMAGES)
      setError(`A moment holds at most ${String(MAX_IMAGES)} photographs.`);
    editEvent(id, { images: next.slice(0, MAX_IMAGES) });
  };

  const listed = useMemo(() => {
    if (!deck) return [];
    if (deck.order === 'manual') return deck.events;
    return byTime(deck.events, now);
  }, [deck, now]);
  const listedIds = useMemo(() => listed.map((e) => e.id), [listed]);

  const reorder = useReorder(listedIds, (ids, moved) => {
    setDeck((d) => {
      if (!d) return d;
      const byId = new Map(d.events.map((e) => [e.id, e]));
      return { ...d, events: ids.flatMap((id) => byId.get(id) ?? []) };
    });
    const headline = deck?.events.find((e) => e.id === moved)?.headline ?? 'Moment';
    announce(
      `${headline} moved to place ${String(ids.indexOf(moved) + 1)} of ${String(ids.length)}`,
    );
    // One order request at a time, so the last move wins; on failure, show what the server has.
    orderChain.current = orderChain.current.then(() =>
      api.reorderEvents(deckId, ids).then(
        () => undefined,
        () => {
          setError('Couldn’t save the new order.');
          return api.deck(deckId).then(
            (fresh) => setDeck((d) => (d ? { ...d, events: orderLike(d.events, fresh) } : d)),
            () => undefined,
          );
        },
      ),
    );
  });

  if (error && !deck) {
    return (
      <main className="page">
        <p className="notice error" role="alert">
          {error} <Link to="/">Back to your decks</Link>
        </p>
      </main>
    );
  }
  if (!deck || !settings) return <p className="loading">Loading the deck…</p>;

  const role = deck.membership.role;
  const owner = role === 'owner';
  const membersDialog = showMembers && (
    <MembersDialog
      deck={deck}
      me={me}
      single={single}
      onClose={() => setShowMembers(false)}
      onLeft={() => navigate('/')}
    />
  );
  const membersButton = (
    <button
      className={phone ? 'icon' : 'btn btn-quiet'}
      aria-label={phone ? 'Members' : undefined}
      onClick={() => setShowMembers(true)}
    >
      <Icon name="people" size={phone ? 22 : 18} />
      {!phone && 'Members'}
    </button>
  );

  // A viewer sees the deck, not the editor (M23).
  if (role === 'viewer') {
    return (
      <div className="editor-page">
        <header className="topbar">
          <div className="editor-bar">
            <div className="editor-title">
              <Link className="icon" to="/" aria-label="Back to decks">
                <Icon name="back" size={20} />
              </Link>
              <span className="name">{deck.name}</span>
            </div>
            <div className="actions">{membersButton}</div>
          </div>
        </header>
        <main className="page">
          <p className="notice" role="status">
            {deck.membership.sharedBy?.name ?? 'Its owner'} shared this deck with you to see. Ask an
            owner to make you an editor if you’d like to change it.
          </p>
          <p style={{ margin: 0 }}>
            <a className="btn btn-primary" href={deckPath(deck)} target="_blank" rel="noopener">
              <Icon name="play" />
              Open the deck
            </a>
          </p>
          <Preview deck={deck} settings={settings} selectedId={selectedId} />
        </main>
        {membersDialog}
      </div>
    );
  }

  const selected = deck.events.find((e) => e.id === selectedId) ?? null;
  const manual = deck.order === 'manual';

  const setOrder = async (keepDateOrder: boolean) => {
    try {
      await save.flush();
      await orderChain.current;
      if (!keepDateOrder) await api.reorderEvents(deckId, listedIds);
      const next = await api.updateDeck(deckId, {
        order: keepDateOrder ? 'chronological' : 'manual',
      });
      setDeck((d) =>
        d ? { ...next, events: keepDateOrder ? d.events : orderLike(d.events, listedIds) } : d,
      );
    } catch {
      setError('Couldn’t change the order.');
    }
  };

  const addMoment = async () => {
    if (adding) return;
    setAdding(true);
    try {
      await save.flush();
      const created = await api.createEvent(deckId, {
        localDateTime: defaultLocal(Date.now()),
        timeZone: HERE,
        headline: 'Something to look forward to',
      });
      setDeck((d) => (d ? { ...d, events: [...d.events, created] } : d));
      setSelectedId(created.id);
      announce('Moment added');
      window.setTimeout(() => document.getElementById('headline')?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t add a moment.');
    } finally {
      setAdding(false);
    }
  };

  const duplicate = async (id: string) => {
    try {
      await save.flush();
      const copy = await api.duplicateEvent(deckId, id);
      setDeck((d) => {
        if (!d) return d;
        const events = [...d.events];
        events.splice(events.findIndex((e) => e.id === id) + 1, 0, copy);
        return { ...d, events };
      });
      setSelectedId(copy.id);
      announce('Moment duplicated');
    } catch {
      setError('Couldn’t duplicate the moment.');
    }
  };

  const remove = async (id: string) => {
    try {
      await save.flush();
      await api.deleteEvent(deckId, id);
      const events = deck.events.filter((e) => e.id !== id);
      setDeck((d) => (d ? { ...d, events: d.events.filter((e) => e.id !== id) } : d));
      setSelectedId(events[0]?.id ?? null);
      announce('Moment deleted');
    } catch {
      setError('Couldn’t delete the moment.');
    }
  };

  const conflicts = Object.keys(stale).length > 0;
  const saveStatus = (
    <>
      <span
        className={`save${save.status === 'saving' ? ' busy' : save.status === 'error' || conflicts ? ' bad' : ''}`}
        role="status"
      >
        {save.status === 'saved' && !conflicts && <Icon name="check" size={14} />}
        {conflicts
          ? 'Not saved'
          : save.status === 'saved'
            ? 'All changes saved'
            : save.status === 'saving'
              ? 'Saving…'
              : phone
                ? 'Couldn’t save.'
                : 'Couldn’t save. Check your connection.'}
      </span>
      {save.status === 'error' && (
        <button className="btn btn-quiet" onClick={() => void save.flush().catch(() => undefined)}>
          Try again
        </button>
      )}
    </>
  );

  const pick = (id: string) => {
    void save.flush().catch(() => undefined);
    setSelectedId(id);
  };
  const position = selected ? listed.findIndex((e) => e.id === selected.id) : -1;

  /** The moments, in the side panel or, on a phone, the sheet (with buttons to move them). */
  const waiting = waitingByMoment(guestBook);
  const momentList = (inSheet: boolean) => (
    <>
      {deck.events.length > 0 && (
        <ol>
          {listed.map((event, i) => {
            const thumb = event.images[0]?.source;
            return (
              <li key={event.id} {...reorder.itemProps(event.id, manual && !inSheet)}>
                <button
                  className={`mrow${event.visible ? '' : ' hidden-moment'}`}
                  aria-current={event.id === selectedId}
                  aria-keyshortcuts={manual ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                  onClick={() => {
                    pick(event.id);
                    if (inSheet) setListing(false);
                  }}
                  onKeyDown={(e) => {
                    if (manual && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                      e.preventDefault();
                      reorder.move(event.id, e.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                >
                  {manual && !inSheet && (
                    <span className="grip">
                      <Grip />
                    </span>
                  )}
                  {thumb ? (
                    <Photo className="thumb" src={mediaUrl(thumb, 640)} alt="" />
                  ) : (
                    <span className="thumb" style={{ background: 'var(--scene-dusk)' }} />
                  )}
                  <span className="text">
                    <span>{event.headline}</span>
                    <span>
                      {momentStatus(event, now)}
                      {waiting.get(event.id) ? ` · ${String(waiting.get(event.id))} waiting` : ''}
                    </span>
                  </span>
                </button>
                {inSheet && manual && (
                  <span className="move">
                    {i > 0 && (
                      <button
                        className="icon"
                        aria-label={`Move ${event.headline} up`}
                        onClick={() => reorder.move(event.id, -1)}
                      >
                        <Icon name="up" size={20} />
                      </button>
                    )}
                    {i < listed.length - 1 && (
                      <button
                        className="icon"
                        aria-label={`Move ${event.headline} down`}
                        onClick={() => reorder.move(event.id, 1)}
                      >
                        <Icon name="down" size={20} />
                      </button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <button
        className="btn btn-quiet add-moment"
        disabled={adding}
        onClick={() => {
          if (inSheet) setListing(false);
          void addMoment();
        }}
      >
        <Icon name="plus" />
        Add a moment
      </button>
      <button
        className="btn btn-quiet add-moment"
        aria-haspopup="dialog"
        onClick={() => {
          if (inSheet) setListing(false);
          void save.flush().then(() => setImporting(true));
        }}
      >
        <Icon name="upload" />
        Import moments
      </button>
      <label className="check" style={{ padding: '10px 8px 0' }}>
        <input
          type="checkbox"
          checked={!manual}
          onChange={(e) => void setOrder(e.target.checked)}
        />
        Keep in date order
      </label>
    </>
  );

  return (
    <div className={phone ? 'editor-page phone-editor' : 'editor-page'}>
      <header className="topbar">
        <div className="editor-bar">
          <div className="editor-title">
            <Link className="icon" to="/" aria-label="Back to decks">
              <Icon name="back" size={20} />
            </Link>
            <div className="field-group" style={{ gap: 2, minWidth: 0 }}>
              {!phone && (
                <span className="crumb">
                  <Link to="/">Decks</Link> / Editing
                </span>
              )}
              <span className="name">{deck.name}</span>
            </div>
            {!phone && saveStatus}
          </div>
          <div className="actions">
            {membersButton}
            {phone ? (
              <button
                className="icon"
                aria-label="Deck settings"
                onClick={() => setEditingSettings(true)}
              >
                <Icon name="gear" size={22} />
              </button>
            ) : (
              <>
                <button className="btn btn-quiet" onClick={() => setEditingSettings(true)}>
                  <Icon name="gear" />
                  Deck settings
                </button>
                <a className="btn btn-quiet" href={deckPath(deck)} target="_blank" rel="noopener">
                  <Icon name="play" />
                  Preview deck
                </a>
              </>
            )}
            {/* Owners print from Share; editors, who don't share, get Print here (M37). */}
            {!owner && !phone && (
              <button className="btn btn-quiet" onClick={() => setPrinting(true)}>
                <Icon name="print" />
                Print
              </button>
            )}
            {owner && (
              <button className="btn btn-primary" onClick={() => setSharing(true)}>
                Share
              </button>
            )}
          </div>
        </div>
      </header>
      {error && (
        <p className="notice error editor-notice" role="alert">
          {error}
        </p>
      )}
      {arrived && (
        <p className="notice editor-notice" role="status">
          Your deck is ready, and private to you for now. The preview shows it as visitors will see
          it; change anything here, and Share it when you like.
        </p>
      )}
      {showTips && <Tips onDone={() => setShowTips(false)} />}
      <div className="editor">
        {phone ? (
          selected && (
            <button className="moment-pick" aria-haspopup="dialog" onClick={() => setListing(true)}>
              {selected.images[0] ? (
                <Photo className="thumb" src={mediaUrl(selected.images[0].source, 640)} alt="" />
              ) : (
                <span className="thumb" style={{ background: 'var(--scene-dusk)' }} />
              )}
              <span className="text">
                <span>{selected.headline}</span>
                <span>
                  Moment {String(position + 1)} of {String(listed.length)} ·{' '}
                  {momentStatus(selected, now)}
                </span>
              </span>
              <Icon name="down" />
            </button>
          )
        ) : (
          <section aria-label="Moments" className="panel moments">
            <div className="moments-head">
              <h2>
                Moments <span className="hint">· {deck.events.length}</span>
              </h2>
              <span className="hint">{manual ? 'Drag to reorder' : 'In date order'}</span>
            </div>
            {momentList(false)}
          </section>
        )}

        {adding ? (
          <section className="form-col" aria-busy="true">
            <div className="panel empty-state" role="status">
              <h2>Adding a moment…</h2>
            </div>
          </section>
        ) : selected ? (
          <MomentForm
            key={`${selected.id}-${String(formRev)}`}
            stale={
              stale[selected.id] && (
                <StaleNotice
                  stale={stale[selected.id] as Stale}
                  now={now}
                  onTheirs={() => resolveStale(selected.id, 'theirs')}
                  onMine={() => resolveStale(selected.id, 'mine')}
                />
              )
            }
            event={selected}
            settings={settings}
            photoProviders={photoProviders}
            videoOn={video}
            deckPhotos={(deck.images ?? []).length > 0}
            inherited={resolveTheme(settings.defaultTheme, deck.theme).countdown}
            inheritedTheme={resolveTheme(settings.defaultTheme, deck.theme).preset}
            onChange={(patch) => editEvent(selected.id, patch)}
            onDuplicate={() => void duplicate(selected.id)}
            onDelete={() => void remove(selected.id)}
            onAddImages={(added) => addImages(selected.id, added)}
            reminders={<MomentReminders deckId={deckId} eventId={selected.id} />}
            guestBook={
              guestBook && (
                <GuestBookPanel
                  deckId={deckId}
                  eventId={selected.id}
                  book={guestBook}
                  open={settings.guestBooks && !!deck.guestBook?.on}
                  photosOpen={guestPhotosFor(deck, settings, selected.id)}
                  onChanged={setGuestBook}
                  changeMoment={(work) =>
                    save.between(async () => {
                      const done = await work();
                      await refreshMoment(selected.id);
                      return done;
                    })
                  }
                />
              )
            }
          />
        ) : (
          <section className="form-col">
            <div className="panel empty-state">
              <h2>Nothing to count down to yet</h2>
              <p className="muted" style={{ margin: 0 }}>
                Add the first moment: a trip, a birthday, a reunion.
              </p>
              <button className="btn btn-primary" onClick={() => void addMoment()}>
                <Icon name="plus" />
                Add a moment
              </button>
            </div>
          </section>
        )}

        {!phone && <Preview deck={deck} settings={settings} selectedId={selectedId} uncover />}
      </div>
      {phone && (
        <nav className="editor-dock" aria-label="Editor">
          <button className="dock-btn" aria-haspopup="dialog" onClick={() => setListing(true)}>
            <Icon name="list" size={22} />
            <span>Moments · {deck.events.length}</span>
          </button>
          <span className="dock-save">{saveStatus}</span>
          <button className="dock-btn" aria-haspopup="dialog" onClick={() => setPreviewing(true)}>
            <Icon name="play" size={22} />
            <span>Preview</span>
          </button>
        </nav>
      )}
      {phone && listing && (
        <Dialog label="Moments" className="sheet" onClose={() => setListing(false)}>
          <div className="sheet-body moments">
            <span className="sheet-grip" aria-hidden="true" />
            <div className="moments-head">
              <h2>
                Moments <span className="hint">· {deck.events.length}</span>
              </h2>
              <button className="icon" aria-label="Close" onClick={() => setListing(false)}>
                <Icon name="close" size={20} />
              </button>
            </div>
            {momentList(true)}
          </div>
        </Dialog>
      )}
      {phone && previewing && (
        <Dialog label="Preview" className="dialog-full" onClose={() => setPreviewing(false)}>
          <div className="preview-bar">
            <span>Preview</span>
            <button
              className="icon"
              aria-label="Close preview"
              onClick={() => setPreviewing(false)}
            >
              <Icon name="close" size={20} />
            </button>
          </div>
          <Preview deck={deck} settings={settings} selectedId={selectedId} fill uncover />
        </Dialog>
      )}
      {membersDialog}
      {sharing && (
        <ShareDialog
          deck={deck}
          origin={origin}
          onClose={() => setSharing(false)}
          onSaved={(d) => setDeck((current) => ({ ...d, events: current?.events ?? d.events }))}
          onPrint={() => {
            setSharing(false);
            setPrinting(true);
          }}
        />
      )}
      {printing && <PrintDialog deck={deck} onClose={() => setPrinting(false)} />}
      {importing && (
        <ImportDialog
          decks={[]}
          deck={deck}
          onClose={() => setImporting(false)}
          onDone={(_, added) => {
            setImporting(false);
            api.deck(deckId).then(
              (d) => setDeck((current) => (current ? { ...current, events: d.events } : d)),
              () => setError('Couldn’t load the new moments. Reload the page.'),
            );
            announce(`${String(added)} ${added === 1 ? 'moment' : 'moments'} added`);
          }}
        />
      )}
      {editingSettings && (
        <DeckSettings
          deck={deck}
          instanceLayout={resolveTheme(settings.defaultTheme).countdown}
          instanceTheme={resolveTheme(settings.defaultTheme).preset}
          guestBooks={settings.guestBooks}
          guestPhotos={settings.guestPhotos}
          settings={settings}
          photoProviders={photoProviders}
          videoOn={video}
          onClose={() => setEditingSettings(false)}
          onSaved={(d) => {
            setDeck((current) => ({ ...d, events: current?.events ?? d.events }));
            setEditingSettings(false);
          }}
          onDelete={() => {
            api.deleteDeck(deckId).then(
              () => navigate('/'),
              () => setError('Couldn’t delete the deck.'),
            );
          }}
        />
      )}
    </div>
  );
}
