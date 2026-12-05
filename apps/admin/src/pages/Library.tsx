import { CollectionSchema, type LibraryImage } from '@daymark/core';
import { useEffect, useRef, useState } from 'react';

import { api, type Me } from '../api';
import { mediaUrl } from '../media';
import { PhotoDialog } from '../PhotoDialog';
import { Icon, Photo, announce } from '../ui';
import { TopBar } from './Dashboard';

/** The image library: admins add images in collections for every owner to pick from. */
export function Library({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [images, setImages] = useState<LibraryImage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collection, setCollection] = useState('');
  const [uploading, setUploading] = useState(0);
  const [editing, setEditing] = useState<LibraryImage | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const files = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .library()
      .then(setImages, (err: unknown) =>
        setError(err instanceof Error ? err.message : 'Couldn’t load the library.'),
      );
  }, []);

  const collections = [...new Set((images ?? []).map((i) => i.collection))];
  const replace = (image: LibraryImage) =>
    setImages((list) => (list ?? []).map((i) => (i.id === image.id ? image : i)));

  const add = async (chosen: File[]) => {
    const name = CollectionSchema.safeParse(collection);
    if (!name.success) {
      setError('Name the collection first, such as Winter or Travel.');
      return;
    }
    setError(null);
    setUploading((n) => n + chosen.length);
    for (const file of chosen) {
      try {
        const image = await api.addToLibrary(file, name.data, '');
        setImages((list) => [...(list ?? []), image]);
      } catch (err) {
        setError(`${file.name}: ${err instanceof Error ? err.message : 'couldn’t upload'}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    announce('Images added to the library');
  };

  const move = async (image: LibraryImage, to: string) => {
    const name = CollectionSchema.safeParse(to);
    if (!name.success || name.data === image.collection) return;
    try {
      replace(await api.updateLibraryImage(image.id, { collection: name.data }));
    } catch {
      setError('Couldn’t move the image.');
    }
  };

  const remove = async (id: string) => {
    try {
      await api.deleteLibraryImage(id);
      setImages((list) => (list ?? []).filter((i) => i.id !== id));
      setConfirming(null);
      announce('Image deleted');
    } catch {
      setError('Couldn’t delete the image.');
    }
  };

  const adding = (
    <div className="library-add">
      <div className="field-group">
        <label className="lbl" htmlFor="collection">
          Collection
        </label>
        <input
          className="field"
          id="collection"
          list="collections"
          maxLength={60}
          placeholder="Winter"
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
        />
        <datalist id="collections">
          {collections.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </div>
      <input
        ref={files}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple
        hidden
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = '';
          if (chosen.length > 0) void add(chosen);
        }}
      />
      <button
        className="btn btn-primary"
        disabled={uploading > 0}
        onClick={() => files.current?.click()}
      >
        <Icon name="plus" />
        {uploading > 0 ? `Uploading ${String(uploading)}…` : 'Add images'}
      </button>
    </div>
  );

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className="page">
        <div className="page-head">
          <div className="field-group">
            <h1>Image library</h1>
            <p className="muted" style={{ margin: 0, fontSize: 16 }}>
              Images every owner can pick for their moments, grouped in collections.
            </p>
          </div>
        </div>
        {images?.length === 0 ? (
          <section className="panel empty-state" aria-label="Add images">
            <span className="empty-mark" aria-hidden="true">
              <Icon name="image" size={28} />
            </span>
            <h2>No pictures yet</h2>
            <p className="muted" style={{ margin: 0, maxWidth: 460 }}>
              Pictures here are offered to everyone on this Daymark, and templates use them. Name a
              collection, such as Travel, and add the first.
            </p>
            {adding}
          </section>
        ) : (
          <section
            className="panel form-panel"
            aria-label="Add images"
            style={{ marginBottom: 24 }}
          >
            {adding}
          </section>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {images === null && !error && <p className="loading">Loading the library…</p>}
        {collections.map((name) => (
          <section key={name} className="field-group" style={{ marginBottom: 28 }}>
            <h2 style={{ margin: 0 }}>{name}</h2>
            <ul className="library-grid library-admin">
              {(images ?? [])
                .filter((i) => i.collection === name)
                .map((image) => (
                  <li key={image.id} className="panel library-card">
                    <button
                      type="button"
                      className="library-item"
                      aria-label={`${image.alt ?? 'Image without a description'}. Edit details`}
                      onClick={() => setEditing(image)}
                    >
                      <Photo src={mediaUrl({ kind: 'library', key: image.key }, 640)} alt="" />
                    </button>
                    <span className="hint">{image.alt ?? 'No description yet'}</span>
                    <label className="lbl" htmlFor={`move-${image.id}`}>
                      Collection
                    </label>
                    <input
                      className="field"
                      id={`move-${image.id}`}
                      list="collections"
                      maxLength={60}
                      defaultValue={image.collection}
                      onBlur={(e) => void move(image, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                    {confirming === image.id ? (
                      <button className="btn btn-danger" onClick={() => void remove(image.id)}>
                        Delete for good
                      </button>
                    ) : (
                      <button className="btn btn-quiet" onClick={() => setConfirming(image.id)}>
                        <Icon name="trash" />
                        Delete
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </main>
      {editing && (
        <PhotoDialog
          image={{
            source: { kind: 'library', key: editing.key },
            ...(editing.focus ? { focus: editing.focus } : {}),
            ...(editing.alt ? { alt: editing.alt } : {}),
          }}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            const id = editing.id;
            setEditing(null);
            api
              .updateLibraryImage(id, { alt: next.alt ?? null, focus: next.focus ?? null })
              .then(replace, () => setError('Couldn’t save the details.'));
          }}
        />
      )}
    </>
  );
}
