// A moment's guest book in the editor (M32): its reactions, and every greeting with approve, hide,
// show and delete, for the deck's owners and editors. Shown whether or not the guest book is open,
// so closing it never hides what is waiting. Photos from guests (M33) wait here too: approving one
// adds it to the moment's photographs (or its memory's album), rejecting one deletes it.
import { REACTIONS, REACTION_LABELS, type DeckGuestBook, type GuestPost } from '@daymark/core';
import { useState } from 'react';

import { ApiError, api } from './api';
import { mediaUrl } from './media';
import { announce } from './ui';

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const STATUS = { pending: 'Waiting', approved: 'Shown', hidden: 'Hidden' } as const;

/** How many greetings and photos wait on each moment. */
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
  photosOpen = false,
  onChanged,
  changeMoment = (work) => work(),
}: {
  deckId: string;
  eventId: string;
  book: DeckGuestBook;
  /** Whether visitors can use the guest book now (the instance's and the deck's switches). */
  open: boolean;
  /** Whether this moment takes photos from guests now (M33). */
  photosOpen?: boolean;
  /** The queue after a change, so the moment list's counts follow. */
  onChanged: (book: DeckGuestBook) => void;
  /**
   * Runs a change that adds a photo to the moment or takes one out (M33), so the editor holds
   * its saves around it and reloads the moment after.
   */
  changeMoment?: <T>(work: () => Promise<T>) => Promise<T>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mine = book.posts.filter((p) => p.eventId === eventId);
  const posts = mine.filter((p) => p.kind === 'greeting');
  const photos = mine.filter((p) => p.kind === 'photo');
  const reactions = book.reactions[eventId];
  const waiting = mine.filter((p) => p.status === 'pending').length;
  const reacted = reactions ? REACTIONS.filter((r) => reactions[r] > 0) : [];
  if (!open && !photosOpen && mine.length === 0) return null;

  const actOnPhoto = async (post: GuestPost, what: 'approved' | 'delete') => {
    setBusy(post.id);
    setError(null);
    try {
      // Only a photo in the moment, or one joining it, changes the moment itself.
      const change =
        post.status === 'approved' || what === 'approved'
          ? changeMoment
          : <T,>(work: () => Promise<T>) => work();
      if (what === 'delete') {
        await change(() => api.deleteGuestPost(deckId, post.id));
        onChanged({ ...book, posts: book.posts.filter((p) => p.id !== post.id) });
        announce(post.status === 'approved' ? 'Photo deleted' : 'Photo rejected');
      } else {
        const saved = await change(() => api.decideGuestPost(deckId, post.id, 'approved'));
        onChanged({ ...book, posts: book.posts.map((p) => (p.id === saved.id ? saved : p)) });
        announce('Photo added to the moment');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Couldn’t change the photo.');
    } finally {
      setBusy(null);
    }
  };
  const from = (p: GuestPost) => `the photo from ${p.author.name}`;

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
      {(photosOpen || photos.length > 0) && (
        <section className="field-group" aria-labelledby={`gp-${eventId}`}>
          <h3 id={`gp-${eventId}`} className="lbl" style={{ margin: 0 }}>
            Photos from guests
          </h3>
          {photos.length === 0 ? (
            <p className="hint" style={{ margin: 0 }}>
              No photos yet.
            </p>
          ) : (
            <ul className="guest-photo-grid">
              {photos.map((p) => (
                <li key={p.id} className="guest-photo-card">
                  {p.photo && (
                    <img
                      src={mediaUrl({ kind: 'upload', key: p.photo.key }, 640)}
                      alt={p.text || `Photo from ${p.author.name}`}
                      loading="lazy"
                    />
                  )}
                  <span className="hint">
                    {p.author.name} · {p.status === 'approved' ? 'In the moment' : 'Waiting'}
                  </span>
                  {p.text && <span className="greeting-text">{p.text}</span>}
                  <div className="actions" style={{ gap: 4 }}>
                    {p.status !== 'approved' && (
                      <button
                        type="button"
                        className="btn btn-quiet"
                        disabled={busy === p.id}
                        aria-label={`Approve ${from(p)}`}
                        onClick={() => void actOnPhoto(p, 'approved')}
                      >
                        Approve
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={busy === p.id}
                      aria-label={`${p.status === 'approved' ? 'Delete' : 'Reject'} ${from(p)}`}
                      onClick={() => void actOnPhoto(p, 'delete')}
                    >
                      {p.status === 'approved' ? 'Delete' : 'Reject'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
