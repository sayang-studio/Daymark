// After the day (M26): a moment whose day is over can become a memory, with a note and photos
// from the day. Shown in the editor's moment form, for the deck's editors and owners.
import {
  ImageUrlSchema,
  MAX_ALBUM,
  daysSince,
  type DeckEvent,
  type EventPatch,
  type ImageInput,
  type InstanceSettings,
} from '@daymark/core';
import { agoWords } from '@daymark/presentation';
import { useRef, useState } from 'react';

import { api } from './api';
import { LibraryPicker } from './LibraryPicker';
import { filesThatFit, mediaUrl, photoKeys } from './media';
import { PhotoDialog } from './PhotoDialog';
import { useRemovedPhoto } from './RemovedPhoto';
import { useReorder } from './reorder';
import { Icon, Photo, announce } from './ui';

const HOLDS = `A memory holds at most ${String(MAX_ALBUM)} photos`;

const asInput = ({ source, focus, alt, credit, video }: ImageInput): ImageInput => ({
  source,
  ...(focus ? { focus } : {}),
  ...(alt ? { alt } : {}),
  ...(credit ? { credit } : {}),
  ...(video ? { video } : {}),
});

/** The memory as the API takes it: the note and the whole album. */
const memoryInput = (event: DeckEvent) => ({
  ...(event.memory?.note ? { note: event.memory.note } : {}),
  images: (event.memory?.images ?? []).map(asInput),
});

export function MemoryPanel({
  event,
  settings,
  now,
  onChange,
}: {
  event: DeckEvent;
  settings: InstanceSettings;
  now: number;
  onChange: (patch: EventPatch) => void;
}) {
  // Uploads land after other edits; they join the album as it is by then.
  const latest = useRef(event);
  latest.current = event;
  const [uploading, setUploading] = useState(0);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const memory = event.memory;
  const ago = agoWords(daysSince(event, now));
  const album = memory?.images ?? [];

  const save = (next: { note?: string; images: ImageInput[] }) => {
    if (next.images.length > MAX_ALBUM) {
      setError(`${HOLDS}, so ${String(next.images.length - MAX_ALBUM)} didn’t fit.`);
    }
    onChange({ memory: { ...next, images: next.images.slice(0, MAX_ALBUM) } });
  };
  const add = (added: ImageInput[]) => {
    const current = memoryInput(latest.current);
    save({ ...current, images: [...current.images, ...added] });
    announce(added.length === 1 ? 'Photo added' : `${String(added.length)} photos added`);
  };

  const upload = async (files: File[]) => {
    const room = MAX_ALBUM - memoryInput(latest.current).images.length;
    const { take, leftOut } = filesThatFit(files, room, HOLDS);
    setError(leftOut);
    setUploading((n) => n + take.length);
    const added: ImageInput[] = [];
    for (const file of take) {
      try {
        added.push({ source: (await api.uploadImage(file)).source });
      } catch (err) {
        const why = `${file.name}: ${err instanceof Error ? err.message : 'couldn’t upload'}`;
        setError((e) => (e ? `${e} ${why}` : why));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (added.length > 0) add(added);
  };

  const addUrl = () => {
    const parsed = ImageUrlSchema.safeParse(url.trim());
    if (!parsed.success) {
      setError('Use an address that starts with https://');
      return;
    }
    setError(null);
    setUrl('');
    add([{ source: { kind: 'url', url: parsed.data } }]);
  };

  const images = album.map(asInput);
  const keys = photoKeys(album);
  const reorder = useReorder(keys, (order) => {
    save({ ...memoryInput(event), images: order.flatMap((k) => images[keys.indexOf(k)] ?? []) });
  });

  const { remove, notice } = useRemovedPhoto({
    images,
    max: MAX_ALBUM,
    noun: 'Photo',
    onChange: (next) => save({ ...memoryInput(event), images: next }),
  });

  if (!memory) {
    return (
      <div className="panel form-panel memory-panel">
        <div className="memory-head">
          <h3>After the day</h3>
          <span className="hint">{ago}</span>
        </div>
        <p className="hint" style={{ margin: 0 }}>
          This moment’s day is over. As a memory it shows “{ago.toLowerCase()}” instead of its
          arrival words, with a note and photos from the day.
        </p>
        <div>
          <button className="btn btn-primary" onClick={() => save({ images: [] })}>
            Make it a memory
          </button>
        </div>
      </div>
    );
  }

  const editingImage = editing === null ? undefined : images[editing];
  return (
    // aria-label rather than aria-labelledby: the latter crashes Firefox's accessibility tree here.
    <section className="panel form-panel memory-panel" aria-label="After the day">
      <div className="memory-head">
        <h3>After the day</h3>
        <span className="hint">{ago}</span>
      </div>
      <div className="field-group">
        <label className="lbl" htmlFor="memory-note">
          Note
        </label>
        <textarea
          className="field"
          id="memory-note"
          rows={3}
          maxLength={500}
          defaultValue={memory.note ?? ''}
          aria-describedby="memory-note-hint"
          onChange={(e) => {
            const { images: current } = memoryInput(latest.current);
            const note = e.target.value.trim() ? e.target.value : null;
            save(note ? { note, images: current } : { images: current });
          }}
        />
        <span className="hint" id="memory-note-hint">
          Shown under “{ago.toLowerCase()}”, up to 500 characters.
        </span>
      </div>
      <div className="field-group">
        <span className="lbl" id="memory-photos">
          Photos from the day{' '}
          <span className="hint">
            · {String(album.length)} of {String(MAX_ALBUM)}
          </span>
        </span>
        {album.length > 0 ? (
          <ul
            className="images"
            aria-labelledby="memory-photos"
            style={{ listStyle: 'none', margin: 0, padding: 0 }}
          >
            {album.map((image, i) => (
              <li key={keys[i]} className="img" {...reorder.itemProps(keys[i] ?? '')}>
                <button
                  type="button"
                  className="open"
                  aria-label={`Photo ${String(i + 1)} from the day${image.alt ? `: ${image.alt}` : ''}. Edit details`}
                  onClick={() => setEditing(i)}
                >
                  <Photo src={mediaUrl(image.source, 640)} alt="" />
                </button>
                <button
                  className="remove"
                  aria-label={`Remove photo ${String(i + 1)} from the day`}
                  onClick={() => remove(i)}
                  onKeyDown={(e) => {
                    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault();
                      reorder.move(keys[i] ?? '', e.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint" style={{ margin: 0 }}>
            No photos from the day yet: the moment keeps its own.
          </p>
        )}
        {notice}
        <div className="image-sources">
          {settings.imageSources.uploads && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                multiple
                hidden
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = '';
                  if (files.length > 0) void upload(files);
                }}
              />
              <button
                className="btn btn-quiet"
                disabled={uploading > 0}
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="plus" />
                {uploading > 0 ? `Uploading ${String(uploading)}…` : 'Add photos'}
              </button>
            </>
          )}
          {settings.imageSources.library && (
            <button className="btn btn-quiet" onClick={() => setPicking(true)}>
              <Icon name="list" />
              From the library
            </button>
          )}
        </div>
        {settings.imageSources.urls && (
          <div className="url-row">
            <label className="sr-only" htmlFor="memory-url">
              Add a photo from the day by its address
            </label>
            <input
              className="field"
              id="memory-url"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addUrl();
                }
              }}
            />
            <button className="btn btn-quiet" onClick={addUrl}>
              <Icon name="plus" />
              Add
            </button>
          </div>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div>
        {confirmUndo ? (
          <div className="memory-undo" role="group" aria-label="No longer a memory">
            <p className="hint" style={{ margin: 0 }}>
              This drops {album.length === 1 ? 'the photo' : `all ${String(album.length)} photos`}
              {memory.note ? ' and the note' : ''} from the day.
            </p>
            <button className="btn btn-danger" onClick={() => onChange({ memory: null })}>
              Drop the memory
            </button>
            <button className="btn btn-quiet" onClick={() => setConfirmUndo(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button
            className="btn btn-quiet"
            onClick={() => {
              // Only an album is worth asking about; an empty memory goes at once.
              if (album.length > 0) setConfirmUndo(true);
              else onChange({ memory: null });
            }}
          >
            No longer a memory
          </button>
        )}
      </div>
      {editingImage && (
        <PhotoDialog
          image={editingImage}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            save({
              ...memoryInput(event),
              images: images.map((img, n) => (n === editing ? next : img)),
            });
            setEditing(null);
          }}
        />
      )}
      {picking && (
        <LibraryPicker
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            add(
              picked.map((p) => ({
                source: { kind: 'library', key: p.key },
                ...(p.focus ? { focus: p.focus } : {}),
                ...(p.alt ? { alt: p.alt } : {}),
              })),
            );
          }}
        />
      )}
    </section>
  );
}
