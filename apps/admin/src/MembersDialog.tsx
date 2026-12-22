// A deck's members (M23): who builds or sees it, adding someone by email, one-time links, and
// leaving. Owners change everything here; everyone else sees the list and may leave.
import type { DeckInvitation, DeckMember, DeckRole, MemberDeck } from '@daymark/core';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { api, type Me } from './api';
import { CopyLink } from './pages/People';
import { Dialog, Icon, announce } from './ui';

const ROLES: { value: DeckRole; label: string }[] = [
  { value: 'editor', label: 'Editor' },
  { value: 'viewer', label: 'Viewer' },
  { value: 'owner', label: 'Owner' },
];
const UNTIL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

/** A role in words, for a sentence: “an editor”. */
export const roleWords = (role: DeckRole) =>
  role === 'owner' ? 'an owner' : role === 'editor' ? 'an editor' : 'a viewer';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || '·';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export function MembersDialog({
  deck,
  me,
  single = false,
  onClose,
  onLeft,
}: {
  deck: MemberDeck;
  me: Me;
  /** Single-owner mode: nobody else has an account, so there's no one to invite. */
  single?: boolean;
  onClose: () => void;
  /** After the signed-in person took themself off the deck. */
  onLeft: () => void;
}) {
  const owner = deck.membership.role === 'owner';
  const [members, setMembers] = useState<DeckMember[] | null>(null);
  const [invites, setInvites] = useState<DeckInvitation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'email' | 'link'>('email');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<DeckRole>('editor');
  const [linkRole, setLinkRole] = useState<DeckRole>('editor');
  const [link, setLink] = useState<string | null>(null);
  // Without mail an invitation by email comes back as a link for the owner to send.
  const [emailLink, setEmailLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const got = await api.members(deck.id);
      setMembers(got.members);
      setInvites(got.invites);
    } catch (err) {
      setError(message(err, 'Couldn’t load the members.'));
    }
  }, [deck.id]);
  useEffect(() => void load(), [load]);

  const act = async (task: () => Promise<unknown>, done?: string) => {
    setError(null);
    setBusy(true);
    try {
      await task();
      if (done) announce(done);
      await load();
    } catch (err) {
      setError(message(err, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Enter their email.');
      return;
    }
    void act(async () => {
      const sent = await api.addMember(deck.id, email.trim(), role);
      setEmail('');
      setEmailLink(sent.link);
      announce(
        sent.mailed
          ? `Invitation sent to ${sent.invite.email ?? 'them'}`
          : 'Invitation link made: send it to them',
      );
    });
  };

  const leave = async () => {
    setBusy(true);
    try {
      await api.removeMember(deck.id, me.id);
      announce(`You left ${deck.name}`);
      onLeft();
    } catch (err) {
      setError(message(err, 'Couldn’t leave the deck.'));
      setBusy(false);
    }
  };

  const maker = members?.find((m) => m.maker);
  return (
    <Dialog label="Members" onClose={onClose}>
      <div className="dialog-body members">
        <div className="dialog-head">
          <h2>Members</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          People who build or see <strong>{deck.name}</strong> with you. Editors change moments,
          photographs and words; viewers see the deck while it is private; owners also share, invite
          and delete.
        </p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {members === null ? (
          !error && <p className="loading">Loading the members…</p>
        ) : (
          <ul className="member-list">
            {members.map((m) => {
              const you = m.id === me.id;
              const name = `${m.name}${you ? ' (you)' : ''}`;
              return (
                <li key={m.id} className="member-row">
                  <span className="member-avatar" aria-hidden="true">
                    {initials(m.name)}
                  </span>
                  <span className="member-who">
                    <span className="member-name">{name}</span>
                    <span className="muted member-email">{m.email}</span>
                  </span>
                  {owner && !m.maker ? (
                    <span className="member-tools">
                      <label className="sr-only" htmlFor={`role-${m.id}`}>
                        Role for {m.name}
                      </label>
                      <select
                        className="field member-role"
                        id={`role-${m.id}`}
                        value={m.role}
                        disabled={busy}
                        onChange={(e) =>
                          void act(
                            () => api.setMemberRole(deck.id, m.id, e.target.value as DeckRole),
                            `${m.name} is now ${roleWords(e.target.value as DeckRole)}`,
                          )
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      {!you && (
                        <button
                          className="icon"
                          aria-label={`Remove ${m.name}`}
                          disabled={busy}
                          onClick={() =>
                            void act(() => api.removeMember(deck.id, m.id), `${m.name} removed`)
                          }
                        >
                          <Icon name="close" />
                        </button>
                      )}
                    </span>
                  ) : (
                    <span className="chip">
                      {m.maker
                        ? 'Owner · made the deck'
                        : (ROLES.find((r) => r.value === m.role)?.label ?? m.role)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {owner && !single && (
          <div className="field-group">
            <div className="seg" role="group" aria-label="Invite">
              <button type="button" aria-pressed={tab === 'email'} onClick={() => setTab('email')}>
                By email
              </button>
              <button type="button" aria-pressed={tab === 'link'} onClick={() => setTab('link')}>
                Anyone, by link
              </button>
            </div>
            {tab === 'email' ? (
              <form className="member-add" onSubmit={add} noValidate>
                <div className="field-group" style={{ flex: '1 1 220px' }}>
                  <label className="lbl" htmlFor="member-email">
                    Their email
                  </label>
                  <input
                    className="field"
                    id="member-email"
                    type="email"
                    autoComplete="off"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="lbl" htmlFor="member-as">
                    As
                  </label>
                  <select
                    className="field"
                    id="member-as"
                    value={role}
                    onChange={(e) => setRole(e.target.value as DeckRole)}
                  >
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Invite
                </button>
                <p className="hint" style={{ margin: 0, flexBasis: '100%' }}>
                  We mail them a link. The deck reaches their dashboard once they accept, with the
                  account they have here or a new one.
                </p>
                {emailLink && (
                  <div style={{ flexBasis: '100%' }}>
                    <CopyLink id="deck-email-link" label="Invitation link" link={emailLink} />
                    <p className="hint" style={{ margin: 0 }}>
                      This Daymark can’t send mail, so send them this link yourself.
                    </p>
                  </div>
                )}
              </form>
            ) : (
              <div className="invite-box">
                <div className="member-add">
                  <div className="field-group">
                    <label className="lbl" htmlFor="link-as">
                      As
                    </label>
                    <select
                      className="field"
                      id="link-as"
                      value={linkRole}
                      onChange={(e) => setLinkRole(e.target.value as DeckRole)}
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        setLink((await api.inviteToDeck(deck.id, linkRole)).link);
                      }, 'Invitation link made')
                    }
                  >
                    Make a link
                  </button>
                </div>
                {link && <CopyLink id="deck-invite-link" label="Invitation link" link={link} />}
                <p className="hint" style={{ margin: 0 }}>
                  Works once, for seven days. It lets them make an account for this deck even while
                  sign-up is closed.
                </p>
              </div>
            )}
            {invites.length > 0 && (
              <ul className="member-list">
                {invites.map((invite) => (
                  <li key={invite.id} className="member-row">
                    <span className="member-who">
                      {invite.email ? `Invited ${invite.email}` : 'A link'} · as{' '}
                      {roleWords(invite.role)} · until {UNTIL.format(new Date(invite.expiresAt))}
                    </span>
                    <button
                      className="btn btn-quiet"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          () => api.withdrawDeckInvite(deck.id, invite.id),
                          'Invitation withdrawn',
                        )
                      }
                    >
                      Withdraw
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {deck.membership.sharedBy && (
          <div className="member-leave">
            <span className="muted">
              {maker?.name ?? deck.membership.sharedBy.name} shared this deck with you as{' '}
              {roleWords(deck.membership.role)}.
            </span>
            <button className="btn btn-quiet" disabled={busy} onClick={() => void leave()}>
              Leave this deck
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
