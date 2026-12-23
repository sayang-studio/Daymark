// The people screen for admins: everyone's accounts, invitations and second steps.
import {
  DEFAULT_SETTINGS,
  NO_QUOTAS,
  formatBytes,
  hasQuotas,
  quotasFor,
  type InstanceSettings,
  type Quotas,
  type Usage,
  type UserRole,
} from '@daymark/core';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { api, type Invitation, type Me, type Person, type Provider, type SecondStep } from '../api';
import { Dialog, Dots, Icon, announce } from '../ui';

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const UNTIL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

/** When someone last signed in, in words: “Today”, “Yesterday”, a date, or “Never”. */
export function lastSeen(iso: string | null, now = Date.now()): string {
  if (!iso) return 'Never';
  const then = new Date(iso);
  const days = Math.floor(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return DAY.format(then);
}

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * An account that works although nobody confirmed its address (M51), so the address may be someone
 * else's. One still waiting for its link (`mustConfirmEmail`) can't sign in and has its own chip.
 */
export const neverConfirmed = (p: Pick<Person, 'emailConfirmed' | 'mustConfirmEmail'>): boolean =>
  !p.emailConfirmed && !p.mustConfirmEmail;

/**
 * How someone still gets in once this Daymark no longer offers their only provider (M35), or null
 * while another way works. Password links are only for accounts with a password: these need the
 * provider's keys back, mail, or `reset-password` on the server.
 */
export function onlyWayIn(
  p: Pick<Person, 'password' | 'providers' | 'secondStep'>,
  offered: readonly Provider[],
  mail: boolean,
): string | null {
  if (p.password || p.secondStep.passkeys > 0) return null;
  if (p.providers.some((id) => offered.includes(id))) return null;
  if (!mail) return 'No way to sign in';
  return p.providers.length > 0 ? 'Signs in by mail only' : null;
}

/** What the list says above it about such accounts; `null` when there are none. */
export function unconfirmedInWords(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? '1 account uses an address nobody has confirmed, so it may belong to someone else. Ask the person to confirm it under Your account, or delete the account.'
    : `${String(count)} accounts use an address nobody has confirmed, so it may belong to someone else. Ask each person to confirm it under Your account, or delete the account.`;
}

/** What someone signs in with besides a password (M31), in words for the People list. */
export function secondStepLabel({ app, passkeys }: SecondStep): string {
  const keys = passkeys === 0 ? null : passkeys === 1 ? 'Passkey' : `${String(passkeys)} passkeys`;
  if (keys && app) return `${keys} and app`;
  if (keys) return keys;
  return app ? 'App' : 'Password only';
}

/** What an admin's password link would turn off, for the confirmation to say; `null` for nothing. */
export function clearedInWords({ app, passkeys }: SecondStep): string | null {
  const keys =
    passkeys === 0
      ? null
      : `removes their ${passkeys === 1 ? 'passkey' : `${String(passkeys)} passkeys`}`;
  if (app && keys) return `turns off their authenticator app and ${keys}`;
  if (app) return 'turns off their authenticator app';
  return keys;
}

/** A read-only link with a Copy button; selecting the field is the fallback. */
export function CopyLink({ id, label, link }: { id: string; label: string; link: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      announce('Link copied');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
      field.current?.select();
    }
  };
  return (
    <div className="field-group">
      <label className="lbl" htmlFor={id}>
        {label}
      </label>
      <div className="copy-row">
        <input
          ref={field}
          className="field"
          id={id}
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
        <button type="button" className="btn btn-primary" onClick={() => void copy()}>
          <Icon name={copied ? 'check' : 'copy'} />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {failed && (
        <p className="field-error" role="alert">
          Couldn’t copy. The link is selected: copy it yourself.
        </p>
      )}
    </div>
  );
}

type Action = 'role' | 'disable' | 'password' | 'delete' | 'approve' | 'unlock';

function PersonMenu({
  person,
  self,
  unlocking,
  onAction,
}: {
  person: Person;
  self: boolean;
  unlocking: boolean;
  onAction: (action: Action) => void;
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
  const item = (label: string, action: Action, danger = false) => (
    <button
      className={danger ? 'navlink danger' : 'navlink'}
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
        aria-label={`Actions for ${person.name}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Dots />
      </button>
      {open && (
        <div className="menu-list">
          {person.awaitingApproval && item('Approve', 'approve')}
          {item(person.role === 'admin' ? 'Make a member' : 'Make admin', 'role')}
          {/* Only an unlock an admin gave can be taken back; a bought one stays (M52). */}
          {unlocking &&
            person.role !== 'admin' &&
            (person.unlocked === null || person.unlocked === 'granted') &&
            item(person.unlocked ? 'Take back the unlock' : 'Give the unlock', 'unlock')}
          {/* An account made with a provider or a link has no password to reset (M35). */}
          {person.password && item('Copy a new password link', 'password')}
          {!self && item(person.disabled ? 'Enable' : 'Disable', 'disable')}
          {!self && item('Delete…', 'delete', true)}
        </div>
      )}
    </div>
  );
}

function InviteDialog({ onClose, onMade }: { onClose: () => void; onMade: () => void }) {
  const [email, setEmail] = useState('');
  const [admin, setAdmin] = useState(false);
  const [made, setMade] = useState<{ link: string; until: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const role: UserRole = admin ? 'admin' : 'user';
      const { link, invite } = await api.invite(email.trim() || null, role);
      setMade({ link, until: UNTIL.format(new Date(invite.expiresAt)) });
      onMade();
    } catch (err) {
      setError(message(err, 'Couldn’t make the invitation.'));
    }
    setBusy(false);
  };
  return (
    <Dialog label="Invite someone" onClose={onClose}>
      {made ? (
        <div className="dialog-body">
          <h2>Invite someone</h2>
          <CopyLink id="invite-link" label="Invitation link" link={made.link} />
          <p className="hint" style={{ margin: 0 }}>
            Send it any way you like. It works once, until {made.until}.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <h2>Invite someone</h2>
          <div className="field-group">
            <label className="lbl" htmlFor="invite-email">
              Their email (optional)
            </label>
            <input
              className="field"
              id="invite-email"
              type="email"
              autoFocus
              value={email}
              aria-describedby="invite-email-hint"
              onChange={(e) => setEmail(e.target.value)}
            />
            <span className="hint" id="invite-email-hint">
              Fills in the sign-up form for them; they can change it.
            </span>
          </div>
          <label className="check">
            <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
            Make them an admin
          </label>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Make a link
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function PasswordLinkDialog({
  person,
  self,
  onClose,
  onMade,
}: {
  person: Person;
  self: boolean;
  onClose: () => void;
  onMade: () => void;
}) {
  // A link for someone with a second step also clears it (M31), so the admin confirms that first.
  const clears = self ? null : clearedInWords(person.secondStep);
  const [confirmed, setConfirmed] = useState(clears === null);
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = person.name.split(/\s+/)[0] ?? person.name;
  useEffect(() => {
    if (!confirmed) return;
    api.passwordLink(person.id).then(
      (made) => {
        setLink(made.link);
        if (made.cleared) onMade();
      },
      (err: unknown) => setError(message(err, 'Couldn’t make the link.')),
    );
    // Made once per confirmation; `onMade` only refreshes the list.
  }, [person.id, confirmed]);
  return (
    <Dialog label={`New password for ${person.name}`} onClose={onClose}>
      <div className="dialog-body">
        <h2>A new password for {confirmed ? person.name : `${first}?`}</h2>
        {!confirmed && clears && (
          <>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
              {first} signs in with a second step. The link also <strong>{clears}</strong>, so a
              lost phone or passkey can’t keep them out. They can add them again in their account.
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-quiet" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setConfirmed(true)}>
                Make the link
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {confirmed && !error && !link && <p className="loading">Making the link…</p>}
        {link && (
          <>
            <CopyLink id="password-link" label="Password link" link={link} />
            <p className="hint" style={{ margin: 0 }}>
              Send it to {person.name} yourself. It works once, for a day; choosing a password signs
              them out everywhere. Their current password works until then.
              {clears && ' Their second step is off now.'}
            </p>
          </>
        )}
        {confirmed && (
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Done
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** `205 MB of 500 MB`, or what they keep when there is no limit for them. */
function storageWords(usage: Usage | undefined, limitMb: number | null): string {
  if (!usage) return '…';
  const used = formatBytes(usage.bytes);
  return limitMb === null ? used : `${used} of ${formatBytes(limitMb * 1024 * 1024)}`;
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

function DeleteDialog({
  person,
  onClose,
  onDeleted,
}: {
  person: Person;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [what, setWhat] = useState<{ decks: number; uploads: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.removal(person.id).then(setWhat, (err: unknown) => setError(message(err, 'Try again.')));
  }, [person.id]);
  const first = person.name.split(/\s+/)[0] ?? person.name;
  const remove = async () => {
    setBusy(true);
    try {
      await api.deletePerson(person.id);
      announce(`${person.name} deleted`);
      onDeleted();
    } catch (err) {
      setError(message(err, 'Couldn’t delete them.'));
      setBusy(false);
    }
  };
  return (
    <Dialog label={`Delete ${person.name}`} onClose={onClose}>
      <div className="dialog-body">
        <h2>Delete {person.name}?</h2>
        {what ? (
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5 }}>
            Their account goes, and with it <strong>{plural(what.decks, 'deck', 'decks')}</strong>{' '}
            and{' '}
            <strong>{plural(what.uploads, 'uploaded photograph', 'uploaded photographs')}</strong>.
            Links to those decks stop working. This can’t be undone.
          </p>
        ) : (
          !error && <p className="loading">Counting their decks…</p>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Keep them
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={!what || busy}
            onClick={() => void remove()}
          >
            {what
              ? `Delete ${first} and ${plural(what.decks, 'deck', 'decks')}`
              : `Delete ${first}`}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function RoleChips({
  person: p,
  mail,
  providers,
}: {
  person: Person;
  mail: boolean;
  providers: readonly Provider[];
}) {
  const way = onlyWayIn(p, providers, mail);
  return (
    <>
      <span className={p.role === 'admin' ? 'chip lock' : 'chip'}>
        {p.role === 'admin' ? 'Admin' : 'Member'}
      </span>
      {p.disabled && <span className="chip off">Disabled</span>}
      {p.unlocked && (
        <span className="chip ok nowrap">
          {p.unlocked === 'paid'
            ? 'Unlocked'
            : p.unlocked === 'granted'
              ? 'Unlock given'
              : 'Unlock kept'}
        </span>
      )}
      {p.awaitingApproval && <span className="chip lock nowrap">Waiting for approval</span>}
      {p.mustConfirmEmail && !p.emailConfirmed && (
        <span className="chip off nowrap">Email not confirmed</span>
      )}
      {mail && neverConfirmed(p) && <span className="chip lock nowrap">Unconfirmed</span>}
      {way && <span className="chip off nowrap">{way}</span>}
    </>
  );
}

/** Their second step; `named` where no column heading says what it is. */
function SecondStepChip({ person: p, named = false }: { person: Person; named?: boolean }) {
  return (
    <span
      className={p.secondStep.app || p.secondStep.passkeys ? 'chip ok nowrap' : 'chip off nowrap'}
    >
      {named && <span className="sr-only">Second step: </span>}
      {secondStepLabel(p.secondStep)}
    </span>
  );
}

/** The settings screen's People panel: admins only (M21). */
export function People({
  me,
  single,
  mail,
  providers = [],
  quotas = NO_QUOTAS,
  unlock = DEFAULT_SETTINGS.unlock,
}: {
  me: Me;
  single: boolean;
  /** Whether mail is set up: without it nobody can confirm an address, so none is pointed out. */
  mail: boolean;
  /** The sign-in providers this Daymark has keys for (M35). */
  providers?: readonly Provider[];
  /** The unlock (M52): while it is sold, admins can give it, and it widens a person's limits. */
  unlock?: InstanceSettings['unlock'];
  /** With any limit set (M38), each row shows what the person keeps against it. */
  quotas?: Quotas;
}) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [usage, setUsage] = useState<Record<string, Usage> | null>(null);
  const limited = hasQuotas(quotas);
  const limitsOf = (p: Person) =>
    p.role === 'admin' ? NO_QUOTAS : quotasFor({ quotas, unlock }, p.unlocked);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: 'invite' }
    | { kind: 'password'; person: Person }
    | { kind: 'delete'; person: Person }
    | null
  >(null);

  const load = useCallback(async () => {
    try {
      const { users, invites: open } = await api.people();
      setPeople(users);
      setInvites(open);
      if (limited) setUsage((await api.usage()).usage);
    } catch (err) {
      setError(message(err, 'Couldn’t load the people.'));
    }
  }, [limited]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (person: Person, action: Action) => {
    if (action === 'password' || action === 'delete') {
      setDialog({ kind: action, person });
      return;
    }
    setError(null);
    try {
      if (action === 'approve') {
        await api.approve(person.id);
        announce(`${person.name} can sign in now`);
        await load();
        return;
      }
      if (action === 'unlock') {
        await api.setUnlocked(person.id, person.unlocked === null);
        announce(person.unlocked === null ? `${person.name} has the unlock` : 'Unlock taken back');
        await load();
        return;
      }
      if (action === 'role') {
        await api.setRole(person.id, person.role === 'admin' ? 'user' : 'admin');
        // Making yourself a member takes you out of settings.
        if (person.id === me.id) {
          location.assign('/app');
          return;
        }
      } else if (person.disabled) await api.enable(person.id);
      else await api.disable(person.id);
      announce('Saved');
    } catch (err) {
      setError(message(err, 'Couldn’t save.'));
    }
    await load();
  };

  const withdraw = async (id: string) => {
    try {
      await api.withdrawInvitation(id);
      announce('Invitation withdrawn');
    } catch (err) {
      setError(message(err, 'Couldn’t withdraw it.'));
    }
    await load();
  };

  const unconfirmed = unconfirmedInWords(mail ? (people ?? []).filter(neverConfirmed).length : 0);
  return (
    <section className="panel form-panel" aria-label="People">
      {!single && (
        <div>
          <button className="btn btn-primary" onClick={() => setDialog({ kind: 'invite' })}>
            <Icon name="plus" />
            Invite someone
          </button>
        </div>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {unconfirmed && <p className="notice lock">{unconfirmed}</p>}
      {people === null ? (
        !error && <p className="loading">Loading the people…</p>
      ) : (
        <div className="people-scroll">
          <table className={limited ? 'people limited' : 'people'}>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="fold">
                  Role
                </th>
                <th scope="col" className="fold">
                  Second step
                </th>
                <th scope="col" className="num wide-only">
                  Decks
                </th>
                {limited && (
                  <th scope="col" className="wide-only">
                    Storage
                  </th>
                )}
                <th scope="col" className="wide-only">
                  Last signed in
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="person">
                      <span>
                        {p.name}
                        {p.id === me.id && ' (you)'}
                      </span>
                      <span className="person-email">{p.email}</span>
                    </span>
                    {/* Without room for these columns (a phone, or Storage shown) they go under the name. */}
                    <span className="chips folded">
                      <RoleChips person={p} mail={mail} providers={providers} />
                      <SecondStepChip person={p} named />
                    </span>
                  </td>
                  <td className="fold">
                    <span className="chips">
                      <RoleChips person={p} mail={mail} providers={providers} />
                    </span>
                  </td>
                  <td className="fold">
                    <SecondStepChip person={p} />
                  </td>
                  <td className="num wide-only nowrap">
                    {limitsOf(p).decks === null
                      ? p.decks
                      : `${String(p.decks)} of ${String(limitsOf(p).decks)}`}
                  </td>
                  {limited && (
                    <td className="wide-only nowrap">
                      {storageWords(usage?.[p.id], limitsOf(p).storageMb)}
                    </td>
                  )}
                  <td className="wide-only nowrap">{lastSeen(p.lastSignInAt)}</td>
                  <td className="menu-cell">
                    <PersonMenu
                      person={p}
                      self={p.id === me.id}
                      unlocking={unlock.on}
                      onAction={(a) => void act(p, a)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!single && (
        <div className="invites">
          <h3>Open invitations</h3>
          {invites.length === 0 ? (
            <p className="hint" style={{ margin: 0 }}>
              None. An invitation works once, for seven days, even while sign-up is off.
            </p>
          ) : (
            <ul>
              {invites.map((i) => (
                <li key={i.id}>
                  <span>
                    For <strong>{i.email ?? 'anyone with the link'}</strong> · as{' '}
                    {i.role === 'admin' ? 'an admin' : 'a member'} · until{' '}
                    {UNTIL.format(new Date(i.expiresAt))}
                  </span>
                  <button className="btn btn-quiet" onClick={() => void withdraw(i.id)}>
                    Withdraw
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {dialog?.kind === 'invite' && (
        <InviteDialog onClose={() => setDialog(null)} onMade={() => void load()} />
      )}
      {dialog?.kind === 'password' && (
        <PasswordLinkDialog
          person={dialog.person}
          self={dialog.person.id === me.id}
          onClose={() => setDialog(null)}
          onMade={() => void load()}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDialog
          person={dialog.person}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
    </section>
  );
}
