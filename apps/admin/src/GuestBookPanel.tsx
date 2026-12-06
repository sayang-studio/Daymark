// A moment's guest book in the editor (M32): its reactions, and every greeting with approve, hide,
// show and delete, for the deck's owners and editors. Shown whether or not the guest book is open,
// so closing it never hides what is waiting.
import { REACTIONS, REACTION_LABELS, type DeckGuestBook, type GuestPost } from '@daymark/core';
import { useState } from 'react';

import { ApiError, api } from './api';
import { announce } from './ui';

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const STATUS = { pending: 'Waiting', approved: 'Shown', hidden: 'Hidden' } as const;

/** How many greetings wait on each moment. */
export const waitingByMoment = (book: DeckGuestBook | null): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const p of book?.posts ?? []) {
    if (p.status === 'pending') counts.set(p.eventId, (counts.get(p.eventId) ?? 0) + 1);
  }
  return counts;
};

export function GuestBookPanel({
  deckId,
  eventId,
  book,
  open,
  onChanged,
}: {
  deckId: string;
  eventId: string;
  book: DeckGuestBook;
  /** Whether visitors can use the guest book now (the instance's and the deck's switches). */
  open: boolean;
  /** The queue after a change, so the moment list's counts follow. */
  onChanged: (book: DeckGuestBook) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const posts = book.posts.filter((p) => p.eventId === eventId);
  const reactions = book.reactions[eventId];
  const waiting = posts.filter((p) => p.status === 'pending').length;
  const reacted = reactions ? REACTIONS.filter((r) => reactions[r] > 0) : [];
  if (!open && posts.length === 0) return null;

  const act = async (post: GuestPost, what: 'approved' | 'hidden' | 'delete') => {
    setBusy(post.id);
    setError(null);
    try {
      if (what === 'delete') {
        await api.deleteGuestPost(deckId, post.id);
        onChanged({ ...book, posts: book.posts.filter((p) => p.id !== post.id) });
        announce('Greeting deleted');
      } else {
        const saved = await api.decideGuestPost(deckId, post.id, what);
        onChanged({ ...book, posts: book.posts.map((p) => (p.id === saved.id ? saved : p)) });
        announce(what === 'approved' ? 'Greeting shown' : 'Greeting hidden');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Couldn’t change the greeting.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel form-panel guestbook" aria-labelledby={`gb-${eventId}`}>
      <div className="panel-head">
        <h2 id={`gb-${eventId}`}>Guest book</h2>
        {waiting > 0 && <span className="chip waiting">{waiting} waiting</span>}
      </div>
      {!open && (
        <p className="hint" style={{ margin: 0 }}>
          The guest book is closed: visitors don’t see these greetings now.
        </p>
      )}
      {reacted.length > 0 && (
        <ul className="chips" aria-label="Reactions">
          {reacted.map((r) => (
            <li key={r} className="chip">
              {reactions?.[r]} {REACTION_LABELS[r]}
            </li>
          ))}
        </ul>
      )}
      {posts.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          No greetings yet.
        </p>
      ) : (
        <ul className="greetings">
          {posts.map((p) => (
            <li key={p.id} className={`greeting ${p.status}`}>
              <div className="greeting-head">
                <span className="greeting-who">{p.author.name}</span>
                <span className="hint">
                  {STATUS[p.status]} · {DAY.format(new Date(p.createdAt))}
                </span>
              </div>
              <p className="greeting-text">{p.text}</p>
              <div className="actions" style={{ gap: 4 }}>
                {p.status !== 'approved' && (
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy === p.id}
                    aria-label={`${p.status === 'pending' ? 'Approve' : 'Show'} the greeting from ${p.author.name}`}
                    onClick={() => void act(p, 'approved')}
                  >
                    {p.status === 'pending' ? 'Approve' : 'Show'}
                  </button>
                )}
                {p.status !== 'hidden' && (
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy === p.id}
                    aria-label={`Hide the greeting from ${p.author.name}`}
                    onClick={() => void act(p, 'hidden')}
                  >
                    Hide
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={busy === p.id}
                  aria-label={`Delete the greeting from ${p.author.name}`}
                  onClick={() => void act(p, 'delete')}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
