// Adding photos to a moment of someone else's deck (M33), from a phone as much as a computer:
// choose several, add a line about them, watch each upload, and see what the owner made of them.
// Nothing shows on the deck until an owner approves it; until then its uploader may delete it.
import {
  GUEST_PHOTO_CAPTION_MAX,
  momentPath,
  type GuestPhotoPage,
  type GuestPost,
} from '@daymark/core';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';

import { ApiError, api, uploadGuestPhoto } from '../api';
import { mediaUrl } from '../media';
import { SignInShell } from './SignIn';

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; page: GuestPhotoPage };

/** A photo on its way: its own preview while it uploads, or why it couldn't be added. */
type Sending = { id: string; preview: string; share: number; error: string | null };

const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/gif';
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

export function GuestPhotos({ deckRef, momentId }: { deckRef: string; momentId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [caption, setCaption] = useState('');
  const [sending, setSending] = useState<Sending[]>([]);
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () =>
      api.guestPhotoPage(deckRef, momentId).then(
        (page) => setState({ kind: 'ready', page }),
        (err: unknown) =>
          setState(
            err instanceof ApiError && err.status === 404
              ? { kind: 'missing' }
              : {
                  kind: 'error',
                  message: err instanceof Error ? err.message : 'Couldn’t load the moment.',
                },
          ),
      ),
    [deckRef, momentId],
  );
  useEffect(() => void load(), [load]);

  const update = (id: string, change: Partial<Sending>) =>
    setSending((list) => list.map((s) => (s.id === id ? { ...s, ...change } : s)));

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length === 0) return;
    const line = caption.trim();
    const queued = files.map((file) => ({
      file,
      item: { id: crypto.randomUUID(), preview: URL.createObjectURL(file), share: 0, error: null },
    }));
    setSending((list) => [...queued.map((q) => q.item), ...list]);
    let added = 0;
    // One at a time, so a phone on a slow connection isn't sending ten at once.
    for (const { file, item } of queued) {
      try {
        await uploadGuestPhoto(deckRef, momentId, file, line, (share) =>
          update(item.id, { share }),
        );
        added++;
        URL.revokeObjectURL(item.preview);
        setSending((list) => list.filter((s) => s.id !== item.id));
        await load();
      } catch (err) {
        update(item.id, {
          error: err instanceof Error ? err.message : 'Couldn’t add this photo.',
        });
      }
    }
    if (added > 0) {
      setCaption('');
      setStatus(
        added === 1
          ? 'Your photo is with the owner.'
          : `Your ${String(added)} photos are with the owner.`,
      );
    }
  };

  const remove = async (post: GuestPost) => {
    try {
      await api.deleteGuestPhoto(deckRef, post.id);
      setStatus('Photo deleted.');
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Couldn’t delete the photo.');
    }
  };

  const back = momentPath(deckRef, momentId);
  let body;
  if (state.kind === 'loading') {
    body = <p className="loading">Loading…</p>;
  } else if (state.kind === 'missing' || state.kind === 'error') {
    body = (
      <>
        <h1>{state.kind === 'missing' ? 'This moment takes no photos' : 'Something went wrong'}</h1>
        <p className="notice error" role="alert">
          {state.kind === 'missing'
            ? 'Its owner hasn’t asked for photos from guests, or the moment isn’t here any more. If the deck has a password, open the deck and type it first.'
            : state.message}
        </p>
        <div>
          <a className="btn btn-quiet" href={back}>
            Back to the deck
          </a>
        </div>
      </>
    );
  } else {
    const { page } = state;
    const used = page.limit - page.left;
    body = (
      <>
        <div className="guest-photos-head">
          <a href={back}>← Back to the deck</a>
          <p className="eyebrow">
            {page.deck.name} · {page.moment.headline}
          </p>
          <h1>Add your photos</h1>
          <p className="muted" style={{ margin: 0, fontSize: 16 }}>
            The owner sees them first. Daymark keeps no location or camera details.
          </p>
        </div>
        <div className="form-col guest-photos-form" style={{ gap: 14 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={page.left === 0}
            onClick={() => input.current?.click()}
          >
            Choose photos
          </button>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            aria-label="Choose photos"
            onChange={(e) => void choose(e)}
          />
          <div className="field-group" style={{ gap: 6 }}>
            <label className="lbl" htmlFor="guest-caption">
              A line about them (optional)
            </label>
            <input
              id="guest-caption"
              className="field"
              value={caption}
              maxLength={GUEST_PHOTO_CAPTION_MAX}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Up to 20 MB each · JPEG, PNG, WebP or AVIF · {used} of {page.limit} used on this deck
          </p>
        </div>
        <p className="hint" role="status" style={{ margin: 0 }}>
          {status}
        </p>
        {sending.length + page.photos.length > 0 && (
          <section aria-labelledby="guest-mine" className="guest-photos-mine">
            <h2 id="guest-mine" className="eyebrow">
              Your photos
            </h2>
            <ul>
              {sending.map((s) => (
                <li key={s.id} className="guest-photo">
                  <img src={s.preview} alt="" />
                  <div>
                    {s.error ? (
                      <>
                        <span className="state error">Couldn’t add it</span>
                        <span className="hint">{s.error}</span>
                      </>
                    ) : (
                      <>
                        <span className="state">Uploading…</span>
                        <span
                          className="bar"
                          role="progressbar"
                          aria-label="Uploading"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(s.share * 100)}
                        >
                          <span style={{ width: `${String(Math.round(s.share * 100))}%` }} />
                        </span>
                      </>
                    )}
                  </div>
                </li>
              ))}
              {page.photos.map((post) => (
                <li key={post.id} className="guest-photo">
                  {post.photo && (
                    <img src={mediaUrl({ kind: 'upload', key: post.photo.key }, 640)} alt="" />
                  )}
                  <div>
                    <span className="state">
                      {post.status === 'approved' ? 'Shown in the deck' : 'Waiting for the owner'}
                    </span>
                    {post.text && <span className="guest-photo-caption">{post.text}</span>}
                    <span className="hint">Added {DAY.format(new Date(post.createdAt))}</span>
                  </div>
                  {post.status !== 'approved' && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      aria-label={`Delete ${post.text ? `“${post.text}”` : 'this photo'}`}
                      onClick={() => void remove(post)}
                    >
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }
  return <SignInShell>{body}</SignInShell>;
}
