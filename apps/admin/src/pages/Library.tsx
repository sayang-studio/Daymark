// The image library screen, where admins keep the collections every owner picks images from.
import { CollectionSchema, type LibraryCollection, type LibraryImage } from '@daymark/core';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { api, type Me } from '../api';
import { CollectionCombobox } from '../CollectionCombobox';
import { mediaUrl } from '../media';
import { PhotoDialog } from '../PhotoDialog';
import { moveTo, useReorder } from '../reorder';
import { Dialog, Dots, Grip, Icon, Photo, announce } from '../ui';
import { TopBar } from './Dashboard';

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * The image library (M43): admins make collections, then add images to them, for every owner to
 * pick from. Collections are renamed, ordered, given a cover and emptied before they go.
 */
export function Library({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [collections, setCollections] = useState<LibraryCollection[] | null>(null);
  const [images, setImages] = useState<LibraryImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [uploading, setUploading] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<LibraryImage | null>(null);
  const [moving, setMoving] = useState<LibraryImage[] | null>(null);
  const [deleting, setDeleting] = useState<LibraryCollection | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);

  // Changes overlap (uploads into two collections, a reorder meanwhile): only the latest load shows.
  const loads = useRef(0);
  const load = useCallback(() => {
    const ticket = ++loads.current;
    return Promise.all([api.collections(), api.library()]).then(
      ([c, i]) => {
        if (ticket !== loads.current) return;
        setCollections(c);
        setImages(i);
        setSelected((s) => s.filter((id) => i.some((x) => x.id === id)));
      },
      (err: unknown) => setError(message(err, 'Couldn’t load the library.')),
    );
  }, []);
  useEffect(() => void load(), [load]);

  /** Runs a change, then shows the library as the server has it. */
  const run = async (work: () => Promise<unknown>, failed: string, done?: string) => {
    try {
      setError(null);
      await work();
      if (done) announce(done);
    } catch (err) {
      setError(message(err, failed));
    }
    await load();
  };

  const create = async (name: string) => {
    const made = await api.createCollection({ name });
    setCollections((list) => [...(list ?? []), made]);
    announce(`Collection ${made.name} made`);
    return made;
  };

  const add = async (collectionId: string, chosen: File[]) => {
    setError(null);
    setUploading((u) => ({ ...u, [collectionId]: (u[collectionId] ?? 0) + chosen.length }));
    for (const file of chosen) {
      try {
        const image = await api.addToLibrary(file, collectionId, '');
        setImages((list) => [...list, image]);
      } catch (err) {
        setError(`${file.name}: ${message(err, 'couldn’t upload')}`);
      } finally {
        setUploading((u) => ({ ...u, [collectionId]: (u[collectionId] ?? 1) - 1 }));
      }
    }
    announce('Images added to the library');
    await load();
  };

  const reorderCollections = (ids: string[]) => {
    setCollections((list) => ids.flatMap((id) => (list ?? []).filter((c) => c.id === id)));
    void run(() => api.reorderCollections(ids), 'Couldn’t move the collection.');
  };

  const reorderImages = (collectionId: string, ids: string[]) => {
    setImages((list) => [
      ...list.filter((i) => i.collectionId !== collectionId),
      ...ids.flatMap((id) => list.filter((i) => i.id === id)),
    ]);
    void run(() => api.reorderCollection(collectionId, ids), 'Couldn’t move the image.');
  };

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const list = collections ?? [];

  return (
    <>
      <TopBar me={me} onSignOut={onSignOut} />
      <main className={`page library-page${selected.length > 0 ? ' selecting' : ''}`}>
        <div className="page-head">
          <div className="field-group">
            <h1>Image library</h1>
            <p className="muted" style={{ margin: 0, fontSize: 16 }}>
              Images every owner can pick for their moments. Make a collection, then add images to
              it.
            </p>
          </div>
          {list.length > 0 && (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New collection
            </button>
          )}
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
            if (chosen.length > 0 && target.current) void add(target.current, chosen);
          }}
        />
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {collections === null && !error && <p className="loading">Loading the library…</p>}
        {collections?.length === 0 && (
          <section className="panel empty-state" aria-label="Start the library">
            <span className="empty-mark" aria-hidden="true">
              <Icon name="image" size={28} />
            </span>
            <h2>No pictures yet</h2>
            <p className="muted" style={{ margin: 0, maxWidth: 460 }}>
              Pictures here are offered to everyone on this Daymark, and templates use them. Make a
              collection, such as Travel, then add the first.
            </p>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New collection
            </button>
          </section>
        )}
        {selected.length > 0 && (
          <BulkBar
            count={selected.length}
            collections={list}
            onCreate={create}
            onClear={() => setSelected([])}
            onMove={(to) =>
              void run(
                () => api.moveLibraryImages(selected, to.id),
                'Couldn’t move the images.',
                `${String(selected.length)} images moved to ${to.name}`,
              ).then(() => setSelected([]))
            }
            onDelete={() =>
              void run(
                () => api.deleteLibraryImages(selected),
                'Couldn’t delete the images.',
                `${String(selected.length)} images deleted`,
              ).then(() => setSelected([]))
            }
          />
        )}
        {list.map((collection, index) => (
          <CollectionSection
            key={collection.id}
            collection={collection}
            images={images.filter((i) => i.collectionId === collection.id)}
            first={index === 0}
            last={index === list.length - 1}
            uploading={uploading[collection.id] ?? 0}
            selected={selected}
            onToggle={toggle}
            onMove={(delta) =>
              reorderCollections(
                moveTo(
                  list.map((c) => c.id),
                  collection.id,
                  index + delta,
                ),
              )
            }
            onAdd={() => {
              target.current = collection.id;
              files.current?.click();
            }}
            onRename={(patch) =>
              run(
                () => api.updateCollection(collection.id, patch),
                'Couldn’t rename the collection.',
                'Collection saved',
              )
            }
            onDelete={() => setDeleting(collection)}
            onCover={(image) =>
              void run(
                () => api.updateCollection(collection.id, { coverId: image.id }),
                'Couldn’t set the cover.',
                'Cover chosen',
              )
            }
            onEdit={setEditing}
            onMoveImage={(image) => setMoving([image])}
            onDeleteImage={(image) =>
              void run(
                () => api.deleteLibraryImages([image.id]),
                'Couldn’t delete the image.',
                'Image deleted',
              )
            }
            onReorder={(ids) => reorderImages(collection.id, ids)}
          />
        ))}
        {list.length > 0 && (
          <p className="hint" style={{ margin: 0 }}>
            Select images with their boxes to move or delete several at once. To reorder, drag an
            image by its handle, or focus the handle and use the arrow keys.
          </p>
        )}
      </main>
      {creating && (
        <NewCollection
          onClose={() => setCreating(false)}
          onMade={(made) => {
            setCreating(false);
            setCollections((l) => [...(l ?? []), made]);
            announce(`Collection ${made.name} made. Add images to it.`);
          }}
        />
      )}
      {moving && (
        <MoveDialog
          images={moving}
          collections={list}
          onCreate={create}
          onClose={() => setMoving(null)}
          onMove={(to) => {
            const ids = moving.map((i) => i.id);
            setMoving(null);
            void run(
              () => api.moveLibraryImages(ids, to.id),
              'Couldn’t move the image.',
              `Moved to ${to.name}`,
            );
          }}
        />
      )}
      {deleting && (
        <DeleteCollection
          collection={deleting}
          collections={list}
          onCreate={create}
          onClose={() => setDeleting(null)}
          onDelete={(moveTo) => {
            const id = deleting.id;
            const name = deleting.name;
            setDeleting(null);
            void run(
              () => api.deleteCollection(id, moveTo),
              'Couldn’t delete the collection.',
              `${name} deleted`,
            );
          }}
        />
      )}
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
            void run(
              () =>
                api.updateLibraryImage(id, { alt: next.alt ?? null, focus: next.focus ?? null }),
              'Couldn’t save the details.',
            );
          }}
        />
      )}
    </>
  );
}

function CollectionSection({
  collection,
  images,
  first,
  last,
  uploading,
  selected,
  onToggle,
  onMove,
  onAdd,
  onRename,
  onDelete,
  onCover,
  onEdit,
  onMoveImage,
  onDeleteImage,
  onReorder,
}: {
  collection: LibraryCollection;
  images: LibraryImage[];
  first: boolean;
  last: boolean;
  uploading: number;
  selected: string[];
  onToggle: (id: string) => void;
  onMove: (delta: number) => void;
  onAdd: () => void;
  onRename: (patch: { name: string; description: string | null }) => Promise<void>;
  onDelete: () => void;
  onCover: (image: LibraryImage) => void;
  onEdit: (image: LibraryImage) => void;
  onMoveImage: (image: LibraryImage) => void;
  onDeleteImage: (image: LibraryImage) => void;
  onReorder: (ids: string[]) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const headingId = `collection-${collection.id}`;
  const ids = images.map((i) => i.id);
  const reorder = useReorder(ids, (next, moved) => {
    onReorder(next);
    const image = images.find((i) => i.id === moved);
    announce(
      `${image?.alt ?? 'Image'} moved to ${String(next.indexOf(moved) + 1)} of ${String(next.length)}`,
    );
  });

  return (
    // A group, not a region: Firefox's page crashes under axe on labelled regions (m24.md).
    <div className="panel library-collection" role="group" aria-labelledby={headingId}>
      <div className="collection-head">
        <span className="collection-cover" aria-hidden="true">
          {collection.cover ? (
            <Photo src={mediaUrl({ kind: 'library', key: collection.cover.key }, 160)} alt="" />
          ) : (
            <Icon name="image" size={26} />
          )}
        </span>
        {renaming ? (
          <RenameForm
            collection={collection}
            headingId={headingId}
            onCancel={() => setRenaming(false)}
            onSave={async (patch) => {
              await onRename(patch);
              setRenaming(false);
            }}
          />
        ) : (
          <div className="collection-title">
            <h2 id={headingId}>{collection.name}</h2>
            <span className="hint">
              {collection.count === 0
                ? 'No images yet. Add the first, or delete the collection.'
                : `${String(collection.count)} ${collection.count === 1 ? 'image' : 'images'}`}
              {collection.description ? ` · ${collection.description}` : ''}
            </span>
          </div>
        )}
        <div className="collection-actions">
          <button
            className="icon"
            aria-label={`Move ${collection.name} up`}
            disabled={first}
            onClick={() => onMove(-1)}
          >
            <Icon name="up" />
          </button>
          <button
            className="icon"
            aria-label={`Move ${collection.name} down`}
            disabled={last}
            onClick={() => onMove(1)}
          >
            <Icon name="down" />
          </button>
          {!renaming && (
            <button className="btn btn-quiet" onClick={() => setRenaming(true)}>
              Rename
            </button>
          )}
          <button className="btn btn-primary" disabled={uploading > 0} onClick={onAdd}>
            <Icon name="plus" />
            {uploading > 0 ? `Uploading ${String(uploading)}…` : 'Add images'}
            <span className="sr-only"> to {collection.name}</span>
          </button>
          <button className="icon" aria-label={`Delete ${collection.name}`} onClick={onDelete}>
            <Icon name="trash" />
          </button>
        </div>
      </div>
      {images.length > 0 && (
        <ul className="library-grid library-admin">
          {images.map((image, i) => {
            const on = selected.includes(image.id);
            const name = image.alt ?? 'Image without a description';
            return (
              <li
                key={image.id}
                className={`panel library-card${on ? ' on' : ''}`}
                {...reorder.itemProps(image.id)}
              >
                <button
                  type="button"
                  className="library-item"
                  aria-label={`${name}. Edit details`}
                  onClick={() => onEdit(image)}
                >
                  <Photo src={mediaUrl({ kind: 'library', key: image.key }, 640)} alt="" />
                </button>
                <input
                  className="library-pick"
                  type="checkbox"
                  aria-label={`Select ${name}`}
                  checked={on}
                  onChange={() => onToggle(image.id)}
                />
                {collection.cover?.id === image.id && <span className="library-badge">Cover</span>}
                <span className="hint">{image.alt ?? 'No description yet'}</span>
                <div className="library-card-row">
                  <button
                    type="button"
                    className="icon grip"
                    aria-label={`Reorder ${name}, ${String(i + 1)} of ${String(images.length)}: drag, or use the arrow keys`}
                    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
                    onKeyDown={(e) => {
                      const delta =
                        e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                          ? -1
                          : e.key === 'ArrowRight' || e.key === 'ArrowDown'
                            ? 1
                            : 0;
                      if (delta === 0) return;
                      e.preventDefault();
                      const button = e.currentTarget;
                      reorder.move(image.id, delta);
                      // The list re-renders in its new order; keep the handle in focus.
                      requestAnimationFrame(() => button.focus());
                    }}
                  >
                    <Grip />
                  </button>
                  <ImageMenu
                    name={name}
                    isCover={collection.cover?.id === image.id}
                    onCover={() => onCover(image)}
                    onMove={() => onMoveImage(image)}
                    onDelete={() => onDeleteImage(image)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RenameForm({
  collection,
  headingId,
  onCancel,
  onSave,
}: {
  collection: LibraryCollection;
  headingId: string;
  onCancel: () => void;
  onSave: (patch: { name: string; description: string | null }) => Promise<void>;
}) {
  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = CollectionSchema.safeParse(name);
    if (!parsed.success) return;
    void onSave({ name: parsed.data, description: description.trim() || null });
  };
  return (
    <form className="collection-rename" onSubmit={submit}>
      <h2 id={headingId} className="sr-only">
        {collection.name}
      </h2>
      <div className="field-group">
        <label className="lbl" htmlFor={`${headingId}-name`}>
          Name
        </label>
        <input
          id={`${headingId}-name`}
          className="field"
          maxLength={60}
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
      </div>
      <div className="field-group">
        <label className="lbl" htmlFor={`${headingId}-about`}>
          Description <span className="hint">(optional)</span>
        </label>
        <input
          id={`${headingId}-about`}
          className="field"
          maxLength={200}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <span className="hint">
        Renaming carries its images along; moments that use them don’t change.
      </span>
      <div className="actions">
        <button className="btn btn-primary" type="submit">
          Save
        </button>
        <button className="btn btn-quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** An image's other actions, behind a button that shows and hides them. */
function ImageMenu({
  name,
  isCover,
  onCover,
  onMove,
  onDelete,
}: {
  name: string;
  isCover: boolean;
  onCover: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <div
      ref={wrap}
      className="image-menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          wrap.current?.querySelector('button')?.focus();
        }
      }}
    >
      <button
        type="button"
        className="icon"
        aria-label={`More for ${name}`}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          setConfirming(false);
        }}
      >
        <Dots />
      </button>
      {open && (
        <div className="image-menu-list">
          {!isCover && (
            <button type="button" className="btn btn-plain" onClick={pick(onCover)}>
              Use as the cover
            </button>
          )}
          <button type="button" className="btn btn-plain" onClick={pick(onMove)}>
            Move to…
          </button>
          {confirming ? (
            <button type="button" className="btn btn-danger" onClick={pick(onDelete)}>
              Delete for good
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-plain danger-text"
              onClick={() => setConfirming(true)}
            >
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function BulkBar({
  count,
  collections,
  onCreate,
  onClear,
  onMove,
  onDelete,
}: {
  count: number;
  collections: LibraryCollection[];
  onCreate: (name: string) => Promise<LibraryCollection>;
  onClear: () => void;
  onMove: (to: LibraryCollection) => void;
  onDelete: () => void;
}) {
  const [to, setTo] = useState<LibraryCollection | null>(null);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="bulk-bar" role="group" aria-label="Selected images">
      <span className="bulk-count">{count} selected</span>
      <div className="bulk-move">
        <CollectionCombobox
          label="Move to"
          up
          collections={collections}
          value={to?.id ?? null}
          onChange={setTo}
          onCreate={onCreate}
        />
        <button className="btn btn-quiet" disabled={!to} onClick={() => to && onMove(to)}>
          Move
        </button>
      </div>
      {confirming ? (
        <button className="btn btn-danger" onClick={onDelete}>
          Delete {count} for good
        </button>
      ) : (
        <button className="btn btn-quiet danger-text" onClick={() => setConfirming(true)}>
          Delete {count}
        </button>
      )}
      <button className="icon" aria-label="Clear the selection" onClick={onClear}>
        <Icon name="close" />
      </button>
    </div>
  );
}

function NewCollection({
  onClose,
  onMade,
}: {
  onClose: () => void;
  onMade: (made: LibraryCollection) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = CollectionSchema.safeParse(name);
    if (!parsed.success) {
      setError('Name the collection, such as Winter or Travel.');
      return;
    }
    setBusy(true);
    try {
      onMade(
        await api.createCollection({
          name: parsed.data,
          ...(description.trim() ? { description: description.trim() } : {}),
        }),
      );
    } catch (err) {
      setError(message(err, 'Couldn’t make the collection.'));
      setBusy(false);
    }
  };
  return (
    <Dialog label="New collection" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <h2>New collection</h2>
        <div className="field-group">
          <label className="lbl" htmlFor="new-collection">
            Name
          </label>
          <input
            id="new-collection"
            className="field"
            maxLength={60}
            placeholder="Winter"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="new-collection-about">
            Description <span className="hint">(optional)</span>
          </label>
          <input
            id="new-collection-about"
            className="field"
            maxLength={200}
            placeholder="Snow, lights and the tree by the window"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Make collection
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveDialog({
  images,
  collections,
  onCreate,
  onClose,
  onMove,
}: {
  images: LibraryImage[];
  collections: LibraryCollection[];
  onCreate: (name: string) => Promise<LibraryCollection>;
  onClose: () => void;
  onMove: (to: LibraryCollection) => void;
}) {
  const [to, setTo] = useState<LibraryCollection | null>(null);
  const from = [...new Set(images.map((i) => i.collectionId))];
  return (
    <Dialog label="Move to a collection" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (to) onMove(to);
        }}
      >
        <h2>Move to a collection</h2>
        <CollectionCombobox
          label="Collection"
          collections={collections}
          value={to?.id ?? null}
          onChange={setTo}
          onCreate={onCreate}
          exclude={from.length === 1 ? from : []}
        />
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={!to}>
            Move
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteCollection({
  collection,
  collections,
  onCreate,
  onClose,
  onDelete,
}: {
  collection: LibraryCollection;
  collections: LibraryCollection[];
  onCreate: (name: string) => Promise<LibraryCollection>;
  onClose: () => void;
  onDelete: (moveTo?: string) => void;
}) {
  const [to, setTo] = useState<LibraryCollection | null>(null);
  const empty = collection.count === 0;
  const images = `${String(collection.count)} ${collection.count === 1 ? 'image' : 'images'}`;
  return (
    <Dialog label={`Delete ${collection.name}?`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (empty) onDelete();
          else if (to) onDelete(to.id);
        }}
      >
        <h2>Delete {collection.name}?</h2>
        {empty ? (
          <p className="muted" style={{ margin: 0 }}>
            It has no images.
          </p>
        ) : (
          <>
            <p className="muted" style={{ margin: 0 }}>
              It still holds {images}. Move them to another collection first; moments that use them
              keep showing them.
            </p>
            <CollectionCombobox
              label="Move its images to"
              collections={collections}
              value={to?.id ?? null}
              onChange={setTo}
              onCreate={onCreate}
              exclude={[collection.id]}
            />
          </>
        )}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-danger" type="submit" disabled={!empty && !to}>
            {empty ? 'Delete' : `Move ${images} and delete`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
