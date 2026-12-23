// The dashboard: the signed-in person's decks as cards, and the top bar every screen shares.
import {
  displayOrder,
  fillYears,
  memoryYears,
  occurrence,
  template,
  themePreset,
  type MemberDeck,
  type PhotoProvider,
} from '@daymark/core';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';

import { api, type Me } from '../api';
import {
  daysUntil,
  deckChips,
  deckMeta,
  deckPath,
  HERE,
  inDays,
  nextMoment,
  tooLargeToImport,
} from '../deck-info';
import { newDeck, usableLibrary, type Start } from '../first-deck';
import { DeckSettings, ImportDialog, MembersDialog, PrintDialog, ShareDialog } from '../lazy';
import { TemplatePicker } from '../TemplatePicker';
import { useReorder } from '../reorder';
import { Link, navigate, usePath } from '../router';
import { mediaUrl } from '../media';
import { Brand, Dialog, Dots, Icon, Mark, Photo, announce } from '../ui';
import { viewsText } from '../ViewsChart';

const SCENES = ['--scene-snow', '--scene-blossom', '--scene-dusk', '--scene-sea'];

export function TopBar({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const path = usePath();
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const initials = me.name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="actions topbar-main">
          <Brand />
          <nav aria-label="Main" className="actions" style={{ gap: 4 }}>
            <Link className="navlink" to="/" aria-current={path === '/' ? 'page' : undefined}>
              Decks
            </Link>
            {me.role === 'admin' && (
              <Link
                className="navlink"
                to="/library"
                aria-current={path === '/library' ? 'page' : undefined}
              >
                Library
              </Link>
            )}
            {me.role === 'admin' && (
              <Link
                className="navlink"
                to="/settings"
                aria-current={path.startsWith('/settings') ? 'page' : undefined}
              >
                Settings
              </Link>
            )}
          </nav>
        </div>
        <div className="menu" ref={menu}>
          <button className="avatar" aria-expanded={open} onClick={() => setOpen(!open)}>
            {/* Named by the hidden words, not aria-label, which would hide the initials. */}
            <span aria-hidden="true">{initials || '·'}</span>
            <span className="sr-only">Account menu</span>
          </button>
          {open && (
            <div className="menu-list">
              <div className="menu-head">
                <span>{me.name}</span>
                <span>{me.email}</span>
              </div>
              <Link className="navlink" to="/account" onClick={() => setOpen(false)}>
                Your account
              </Link>
              <button className="navlink" onClick={onSignOut}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

type DeckAction =
  | 'duplicate'
  | 'toggle-shown'
  | 'toggle-enabled'
  | 'settings'
  | 'share'
  | 'print'
  | 'export'
  | 'members'
  | 'leave'
  | 'unarchive';

/** Who shares a deck, in a few words: “Shared by Ana · you edit”, or “Shared with 2 others”. */
export function sharedLine(deck: MemberDeck): string | null {
  const { sharedBy, role, members } = deck.membership;
  if (sharedBy) {
    const you = role === 'owner' ? 'you own it too' : role === 'editor' ? 'you edit' : 'you view';
    return `Shared by ${sharedBy.name} · ${you}`;
  }
  if (members <= 1) return null;
  return members === 2 ? 'Shared with 1 other' : `Shared with ${String(members - 1)} others`;
}

function DeckMenu({
  deck,
  onAction,
}: {
  deck: MemberDeck;
  onAction: (action: DeckAction) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const owner = deck.membership.role === 'owner';
  const canEdit = deck.membership.role !== 'viewer';
  const item = (label: string, action: DeckAction) => (
    <button
      className="navlink"
      onClick={() => {
        setOpen(false);
        onAction(action);
      }}
    >
      {label}
    </button>
  );
  return (
    <div className="menu" ref={ref}>
      <button
        className="icon"
        aria-label={`More actions for ${deck.name}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Dots />
      </button>
      {open && (
        <div className="menu-list">
          {owner && item('Share and QR code', 'share')}
          {item('Members', 'members')}
          {canEdit && item('Deck settings', 'settings')}
          {canEdit && item('Duplicate', 'duplicate')}
          {canEdit && item('Print', 'print')}
          {canEdit && item('Export', 'export')}
          {owner &&
            item(
              deck.showOnDashboard ? 'Hide from dashboard' : 'Show on dashboard',
              'toggle-shown',
            )}
          {owner && item(deck.enabled ? 'Disable' : 'Enable', 'toggle-enabled')}
          {deck.membership.sharedBy && item('Leave this deck', 'leave')}
        </div>
      )}
    </div>
  );
}

function DeckCard({
  deck,
  index,
  now,
  arranging,
  dragProps,
  onMove,
  onAction,
  views,
}: {
  deck: MemberDeck;
  index: number;
  now: number;
  /** Visits in the last 30 days, once loaded. */
  views?: number | undefined;
  arranging: boolean;
  dragProps: object;
  onMove: (delta: number) => void;
  onAction: (action: DeckAction) => void;
}) {
  const shared = sharedLine(deck);
  const next = nextMoment(deck, now);
  const shown = displayOrder(deck, now);
  const last = shown.at(-1);
  const cover = (next?.event ?? last)?.images[0]?.source;
  const scene = SCENES[index % SCENES.length] ?? '--scene-dusk';
  const allArrived = (!next && shown.length > 0) || !!deck.archived;
  return (
    <article className="card" {...dragProps}>
      <Link to={`/decks/${deck.id}`} className="card-cover" tabIndex={-1} aria-hidden="true">
        {cover ? (
          <Photo
            src={mediaUrl(cover, 1280)}
            alt=""
            className={allArrived || !deck.enabled ? 'muted-scene' : ''}
          />
        ) : (
          <div
            className={`scene${allArrived || !deck.enabled ? ' muted-scene' : ''}`}
            style={{ background: `var(${scene})` }}
          />
        )}
        <div className="shade" />
        <div className="over">
          <span className="next">
            {next?.headline ??
              (last ? fillYears(last.headline, occurrence(last, now).years) : null) ??
              'Add your first moment'}
          </span>
          <span className="days">
            <span>{next ? String(daysUntil(next.at, next.event.timeZone, now)) : '—'}</span>
            <span>
              {next
                ? daysUntil(next.at, next.event.timeZone, now) === 1
                  ? 'day'
                  : 'days'
                : 'arrived'}
            </span>
          </span>
        </div>
      </Link>
      <div className="card-body">
        <div className="card-title">
          <div className="field-group" style={{ gap: 4 }}>
            <h2>
              <Link to={`/decks/${deck.id}`}>{deck.name}</Link>
            </h2>
            <span className="muted" style={{ fontSize: 14 }}>
              {deckMeta(deck, now)}
            </span>
          </div>
          {arranging ? (
            <div className="arrange">
              <button
                className="icon"
                aria-label={`Move ${deck.name} earlier`}
                onClick={() => onMove(-1)}
              >
                <Icon name="up" />
              </button>
              <button
                className="icon"
                aria-label={`Move ${deck.name} later`}
                onClick={() => onMove(1)}
              >
                <Icon name="down" />
              </button>
            </div>
          ) : (
            <DeckMenu deck={deck} onAction={onAction} />
          )}
        </div>
        <div className="chips">
          {deckChips(deck).map((c) => (
            <span key={c.label} className={`chip ${c.tone}`}>
              {c.label}
            </span>
          ))}
        </div>
        {shared && (
          <div className="card-shared">
            <span>
              <Icon name="people" size={18} />
              {shared}
            </span>
            {deck.membership.sharedBy && !arranging && (
              <button
                className="btn btn-quiet"
                aria-label={`Leave ${deck.name}`}
                onClick={() => onAction('leave')}
              >
                Leave
              </button>
            )}
          </div>
        )}
        <div className="card-foot">
          <a className="navlink" href={deckPath(deck)} target="_blank" rel="noopener">
            <Icon name="play" size={16} />
            Present
          </a>
          {deck.membership.role === 'owner' && (
            <button className="navlink" onClick={() => onAction('share')}>
              <Icon name="link" size={16} />
              Share
            </button>
          )}
          {deck.archived && deck.membership.role === 'owner' && !arranging && (
            <button
              className="btn btn-quiet"
              aria-label={`Bring back ${deck.name}`}
              onClick={() => onAction('unarchive')}
            >
              Bring back
            </button>
          )}
          {views !== undefined && (
            <span className="card-views" title="Visits in the last 30 days">
              {viewsText(views)} <span className="sr-only">in the last 30 days</span>
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

function NewDeck({ initial = 'blank', onClose }: { initial?: Start; onClose: () => void }) {
  const [start, setStart] = useState<Start>(initial);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = start === 'blank' ? null : template(start);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen && !name.trim()) {
      setError('Name the deck.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Pictures are a nicety: without settings or the library, the template comes without them.
      const [settings, library] = chosen
        ? await Promise.all([api.settings().catch(() => null), api.library().catch(() => [])])
        : [null, []];
      const input = newDeck(start, name, {
        now: Date.now(),
        timeZone: HERE,
        library: settings ? usableLibrary(settings, library) : [],
      });
      const deck = await api.createDeck(input);
      navigate(`/decks/${deck.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t create the deck.');
      setBusy(false);
    }
  };
  const moments = chosen?.moments.length ?? 0;
  return (
    <Dialog label="New deck" onClose={onClose} wide>
      <form className="dialog-body" onSubmit={(e) => void submit(e)} noValidate>
        <h2>A new deck</h2>
        <TemplatePicker value={start} onChange={setStart} />
        <div className="field-group">
          <label className="lbl" htmlFor="new-name">
            What is it for?
          </label>
          <input
            className="field serif-field"
            id="new-name"
            placeholder={chosen?.deckName ?? 'Winter, worth waiting for'}
            maxLength={80}
            autoFocus
            value={name}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'new-error new-hint' : 'new-hint'}
            onChange={(e) => setName(e.target.value)}
          />
          <span className="hint" id="new-hint">
            {chosen
              ? `Comes with ${String(moments)} ${moments === 1 ? 'moment' : 'moments'}, the ${themePreset(chosen.theme).name} theme and pictures from the library. Change anything after.`
              : 'Name the deck; you add the moments next.'}
          </span>
          {error && (
            <p className="field-error" id="new-error">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create deck'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** The dashboard with no decks: the guided first deck is the one button (M18). */
function NoDecks({ onTemplate, onImport }: { onTemplate: () => void; onImport: () => void }) {
  return (
    <div className="panel empty-state">
      <span className="empty-mark" aria-hidden="true">
        <Mark size={30} />
      </span>
      <h2>Nothing to count down to yet</h2>
      <p className="muted" style={{ margin: 0, maxWidth: 440 }}>
        Three questions and your first deck is on screen: what you’re looking forward to, when, and
        a picture.
      </p>
      <Link className="btn btn-primary" to="/start">
        Make my first deck
      </Link>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>
        or{' '}
        <button className="linkish" onClick={onTemplate}>
          start from a template
        </button>
        , or{' '}
        <button className="linkish" onClick={onImport}>
          import from a calendar or a file
        </button>
      </p>
    </div>
  );
}

/**
 * A year in review (M26): a new private deck made from a year's memories, opened in the editor.
 */
function YearReview({ now, decks }: { now: number; decks: readonly MemberDeck[] }) {
  const thisYear = new Date(now).getFullYear();
  const found = memoryYears(
    decks.filter((d) => d.membership.role !== 'viewer'),
    now,
  );
  // This year stays on offer without any, so there is always one to choose; the server says why not.
  const years = found.length > 0 ? found : [{ year: thisYear, count: 0 }];
  const [chosen, setYear] = useState<number | null>(null);
  const year = chosen ?? years[0]?.year ?? thisYear;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const deck = await api.yearReview(year);
      announce(`${deck.name} created`);
      navigate(`/decks/${deck.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t make the deck.');
      setBusy(false);
    }
  };
  return (
    <section className="year-review" aria-labelledby="year-review-title">
      <div className="field-group" style={{ gap: 6 }}>
        <h2 id="year-review-title">Your year in memories</h2>
        <p>
          A new deck made from a year’s memories in the decks you own or edit, oldest first. It
          starts private; you choose who sees it.
        </p>
      </div>
      <div className="actions">
        <label htmlFor="year-review-year">Year</label>
        <select
          id="year-review-year"
          className="field"
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
        >
          {years.map(({ year: y, count }) => (
            <option key={y} value={y}>
              {count === 0
                ? y
                : `${String(y)}, ${count === 1 ? '1 memory' : `${String(count)} memories`}`}
            </option>
          ))}
        </select>
        <button className="btn btn-gold" disabled={busy} onClick={() => void make()}>
          {busy ? 'Making it…' : 'Make the deck'}
        </button>
      </div>
      {error && (
        <p className="year-review-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function Dashboard({
  me,
  origin,
  single = false,
  archive = false,
  guestBooks = false,
  guestPhotos = false,
  photoProviders = [],
  video = false,
  onSignOut,
}: {
  me: Me;
  /** The public origin that links and QR codes use. */
  origin: string;
  /** Single-owner mode: nobody else to share a deck with. */
  single?: boolean;
  /** The Archive (M26): archived decks only, and the year in review. */
  archive?: boolean;
  /** Whether this Daymark lets owners open guest books (M32). */
  guestBooks?: boolean;
  /** Whether this Daymark lets owners take photos from guests (M33). */
  guestPhotos?: boolean;
  /** Where photographs can be searched (M29), for the deck's own (M44). */
  photoProviders?: readonly PhotoProvider[];
  /** Whether the server prepares videos (M27). */
  video?: boolean;
  onSignOut: () => void;
}) {
  const [decks, setDecks] = useState<MemberDeck[] | null>(null);
  const [membersOf, setMembersOf] = useState<MemberDeck | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [creating, setCreating] = useState<Start | null>(null);
  const [settingsFor, setSettingsFor] = useState<MemberDeck | null>(null);
  const [sharing, setSharing] = useState<MemberDeck | null>(null);
  const [printing, setPrinting] = useState<MemberDeck | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  // Import (M39): a calendar, birthdays or contacts into moments, or a Daymark deck as before.
  const [importOpen, setImportOpen] = useState(false);

  const importDeck = async (file: File) => {
    setImporting(true);
    setError(null);
    setImported(null);
    try {
      const deck = await api.importDeck(file);
      setDecks((ds) => (ds ? [...ds, deck] : ds));
      const notes = [
        deck.access === 'private' ? 'it stays private until you share it' : null,
        deck.slug ? null : 'it has no short link yet',
      ].filter(Boolean);
      setImported(`${deck.name} is imported${notes.length ? `: ${notes.join(', and ')}` : ''}.`);
      announce(`${deck.name} imported`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t import the deck.');
    } finally {
      setImporting(false);
    }
  };

  // View counts are a nicety: if they fail to load, the cards just go without.
  const [views, setViews] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    api.views().then(
      (r) => setViews(r.decks),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    api.decks().then(setDecks, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Couldn’t load your decks.');
    });
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Arranging moves among the decks on this page; the others (archived or not) keep their places
  // after them, and the server still gets every id.
  const ids = useMemo(
    () => (decks ?? []).filter((d) => !!d.archived === archive).map((d) => d.id),
    [decks, archive],
  );
  const reorder = useReorder(ids, (next, moved) => {
    if (!decks) return;
    const byId = new Map(decks.map((d) => [d.id, d]));
    const all = [...next, ...decks.map((d) => d.id).filter((id) => !next.includes(id))];
    setDecks(all.flatMap((id) => byId.get(id) ?? []));
    const name = byId.get(moved)?.name ?? 'Deck';
    announce(`${name} moved to place ${String(next.indexOf(moved) + 1)} of ${String(next.length)}`);
    api.reorderDecks(all).catch(() => setError('Couldn’t save the new order.'));
  });

  const replace = (deck: MemberDeck) =>
    setDecks((ds) => ds?.map((d) => (d.id === deck.id ? deck : d)) ?? ds);
  const drop = (id: string) => setDecks((ds) => ds?.filter((d) => d.id !== id) ?? ds);

  const act = async (deck: MemberDeck, action: DeckAction) => {
    try {
      if (action === 'settings') setSettingsFor(deck);
      else if (action === 'members') setMembersOf(deck);
      else if (action === 'leave') {
        // One click (M23): the deck stays with its owners, who can add you again.
        await api.removeMember(deck.id, me.id);
        drop(deck.id);
        const by = deck.membership.sharedBy?.name;
        setLeft(`You left ${deck.name}.${by ? ` Ask ${by} to add you again.` : ''}`);
        announce(`You left ${deck.name}`);
      } else if (action === 'share') setSharing(deck);
      else if (action === 'print') setPrinting(deck);
      else if (action === 'export') {
        const { blob, name, tooLarge } = await api.exportDeck(deck.id);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (tooLarge) setImported(tooLargeToImport(deck.name, tooLarge));
        announce(`${deck.name} exported`);
      } else if (action === 'duplicate') {
        const copy = await api.duplicateDeck(deck.id);
        setDecks((ds) => (ds ? [...ds, copy] : ds));
        announce(`${copy.name} created`);
      } else if (action === 'unarchive') {
        replace(await api.updateDeck(deck.id, { archive: null }));
        announce(`${deck.name} is back with your decks`);
      } else if (action === 'toggle-shown') {
        replace(await api.updateDeck(deck.id, { showOnDashboard: !deck.showOnDashboard }));
      } else {
        replace(await api.updateDeck(deck.id, { enabled: !deck.enabled }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
  };

  // Archived decks (M26) live in the Archive, not with the rest.
  const listed = (decks ?? []).filter((d) => !!d.archived === archive);
  const archivedCount = (decks ?? []).filter((d) => d.archived).length;
  const visible = listed.filter((d) => archive || showHidden || d.showOnDashboard || arranging);
  const hiddenCount = archive ? 0 : listed.filter((d) => !d.showOnDashboard).length;
  const upcoming = listed
    .flatMap((d) => {
      const n = nextMoment(d, now);
      return n && d.showOnDashboard ? [n] : [];
    })
    .sort((a, b) => a.at - b.at)[0];

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page">
        <div className="page-head">
          <div className="field-group">
            {archive && (
              <Link className="back-link" to="/">
                ← Your decks
              </Link>
            )}
            <h1>{archive ? 'Archive' : 'Your decks'}</h1>
            {archive && (
              <p className="muted" style={{ margin: 0, fontSize: 16 }}>
                Decks whose moments have all arrived. Their memories stay; nothing here counts down.
              </p>
            )}
            {!archive && upcoming && (
              <p className="muted" style={{ margin: 0, fontSize: 16 }}>
                Next up:{' '}
                <strong style={{ fontWeight: 500, color: 'var(--ink)' }}>
                  {upcoming.headline}
                </strong>{' '}
                {inDays(upcoming.at, upcoming.event.timeZone, now)}
              </p>
            )}
          </div>
          {!archive && (
            <div className="actions">
              <Link className="btn btn-quiet" to="/archive">
                Archive{archivedCount > 0 ? ` · ${String(archivedCount)}` : ''}
              </Link>
              {listed.length > 1 && (
                <button
                  className="btn btn-quiet"
                  aria-pressed={arranging}
                  onClick={() => setArranging(!arranging)}
                >
                  <Icon name={arranging ? 'check' : 'list'} />
                  {arranging ? 'Done' : 'Arrange'}
                </button>
              )}
              <button
                className="btn btn-quiet"
                aria-haspopup="dialog"
                disabled={importing}
                onClick={() => setImportOpen(true)}
              >
                <Icon name="upload" />
                {importing ? 'Importing…' : 'Import'}
              </button>
              <button className="btn btn-primary" onClick={() => setCreating('blank')}>
                <Icon name="plus" />
                New deck
              </button>
            </div>
          )}
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {imported && <p className="notice">{imported}</p>}
        {left && (
          <p className="notice" role="status">
            {left}
          </p>
        )}
        {arranging && (
          <p className="hint" style={{ margin: 0 }}>
            Drag the cards, or use the arrows on each, to set the order of your decks.
          </p>
        )}
        {archive && decks && <YearReview now={now} decks={decks} />}
        {decks === null ? (
          <p className="loading">Loading your decks…</p>
        ) : archive && listed.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Nothing is archived yet. When every moment in a deck has arrived, its owners can archive
            it from Deck settings.
          </p>
        ) : decks.length === 0 ? (
          <NoDecks onTemplate={() => setCreating('trip')} onImport={() => setImportOpen(true)} />
        ) : (
          <div className="grid">
            {visible.map((deck, i) => (
              <DeckCard
                key={deck.id}
                deck={deck}
                index={i}
                now={now}
                arranging={arranging}
                dragProps={reorder.itemProps(deck.id, arranging)}
                onMove={(delta) => reorder.move(deck.id, delta)}
                onAction={(a) => void act(deck, a)}
                views={views ? (views[deck.id] ?? 0) : undefined}
              />
            ))}
            {!arranging && !archive && (
              <button className="card-new" onClick={() => setCreating('blank')}>
                <span className="plus">
                  <Icon name="plus" size={22} />
                </span>
                <strong>Start a new deck</strong>
              </button>
            )}
          </div>
        )}
        {hiddenCount > 0 && !arranging && (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            {hiddenCount === 1 ? '1 deck is' : `${String(hiddenCount)} decks are`} hidden from this
            view.{' '}
            <button className="linkish" onClick={() => setShowHidden(!showHidden)}>
              {showHidden ? 'Hide them again' : 'Show hidden decks'}
            </button>
          </p>
        )}
      </main>
      {creating && <NewDeck initial={creating} onClose={() => setCreating(null)} />}
      {importOpen && (
        <ImportDialog
          decks={decks ?? []}
          onClose={() => setImportOpen(false)}
          onDeckFile={(file) => void importDeck(file)}
          onDone={(id, added) => {
            announce(`${String(added)} ${added === 1 ? 'moment' : 'moments'} added`);
            navigate(`/decks/${id}`);
          }}
        />
      )}
      {sharing && (
        <ShareDialog
          deck={sharing}
          origin={origin}
          onClose={() => setSharing(null)}
          onPrint={() => {
            setPrinting(sharing);
            setSharing(null);
          }}
          onSaved={replace}
        />
      )}
      {printing && <PrintDialog deck={printing} onClose={() => setPrinting(null)} />}
      {membersOf && (
        <MembersDialog
          deck={membersOf}
          me={me}
          single={single}
          onClose={() => setMembersOf(null)}
          onLeft={() => {
            drop(membersOf.id);
            setLeft(`You left ${membersOf.name}.`);
            setMembersOf(null);
          }}
        />
      )}
      {settingsFor && (
        <DeckSettings
          deck={settingsFor}
          guestBooks={guestBooks}
          guestPhotos={guestPhotos}
          photoProviders={photoProviders}
          videoOn={video}
          onClose={() => setSettingsFor(null)}
          onSaved={(d) => {
            replace(d);
            setSettingsFor(null);
            if (d.archived && !settingsFor.archived) announce(`${d.name} moved to the Archive`);
          }}
          onDelete={() => {
            const id = settingsFor.id;
            api.deleteDeck(id).then(
              () => {
                drop(id);
                setSettingsFor(null);
                announce('Deck deleted');
              },
              () => setError('Couldn’t delete the deck.'),
            );
          }}
        />
      )}
    </>
  );
}
