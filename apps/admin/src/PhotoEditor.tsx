// A list of photographs and the ways to add them (upload, video, the library, search, a URL),
// each with its details and order: a moment's in the editor, and the deck's own in its settings
// (M44). It hands back the whole list on every change, and new photographs to append.
import {
  ImageUrlSchema,
  type Image,
  type ImageInput,
  type InstanceSettings,
  type PhotoProvider,
} from '@daymark/core';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { api } from './api';
import { LibraryPicker } from './LibraryPicker';
import { PhotoSearch } from './lazy';
import { filesThatFit, mediaUrl, photoKeys, videoPick } from './media';
import { PhotoDialog } from './PhotoDialog';
import { useRemovedPhoto } from './RemovedPhoto';
import { useReorder } from './reorder';
import { Icon, Photo, announce } from './ui';

type Errors = Partial<Record<string, string>>;

/** Images as the API takes them back: without their ids. */
export const toInputs = (images: readonly Image[]): ImageInput[] =>
  images.map(({ source, focus, alt, credit, video }) => ({
    source,
    ...(focus ? { focus } : {}),
    ...(alt ? { alt } : {}),
    ...(credit ? { credit } : {}),
    ...(video ? { video } : {}),
  }));

/** The badge on a video's tile (M27): how it plays, and for a loop how long. */
const videoBadge = (video: { kind: string; seconds: number }) =>
  video.kind === 'loop' ? `Loop · ${String(Math.round(video.seconds))} s` : 'Live';

/** What an image is called: a photograph, a video, or a Live Photo (M27). */
const imageLabel = (image: { video?: { kind: string } | undefined }) =>
  !image.video ? 'Photograph' : image.video.kind === 'live' ? 'Live Photo' : 'Video';

export function PhotoEditor({
  images,
  settings,
  photoProviders,
  videoOn,
  empty,
  listError,
  idPrefix = '',
  room,
  onChange,
  onAdd,
}: {
  images: readonly Image[];
  settings: InstanceSettings;
  /** Where photographs can be searched (M29): providers the server has keys for. */
  photoProviders: readonly PhotoProvider[];
  /** Whether the server prepares videos (M27); uploads must be on too. */
  videoOn: boolean;
  /** What shows while there are none. */
  empty: ReactNode;
  /** What the server or the schema said about the list. */
  listError?: string | undefined;
  /** Keeps ids apart when two of these could be on one page. */
  idPrefix?: string;
  /** How many the list takes, and the words for it. */
  room: { max: number; holds: string };
  /** The whole list, after a removal, a reorder or new details. */
  onChange: (images: ImageInput[]) => void;
  /** Appends to the list as it is when the call lands, after an upload too. */
  onAdd: (images: ImageInput[]) => void;
}) {
  const [errors, setErrors] = useState<Errors>({});
  const [url, setUrl] = useState('');

  const addImage = () => {
    const parsed = ImageUrlSchema.safeParse(url.trim());
    if (!parsed.success) {
      setErrors({ ...errors, imageUrl: 'Use an address that starts with https://' });
      return;
    }
    setErrors({ ...errors, imageUrl: undefined });
    setUrl('');
    onAdd([{ source: { kind: 'url', url: parsed.data } }]);
  };
  const inputs = toInputs(images);
  const { remove, notice } = useRemovedPhoto({
    images: inputs,
    max: room.max,
    noun: 'Photograph',
    onChange,
  });
  const [editingImage, setEditingImage] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [searching, setSearching] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  // A clip, or a Live Photo's still and clip together (M27); the server takes a while over it.
  const uploadVideo = async (files: File[]) => {
    setErrors({ ...errors, imageUrl: undefined });
    const pick = videoPick(files);
    if (!pick) {
      setErrors((e) => ({
        ...e,
        imageUrl: 'Choose one video, or a Live Photo’s photo and its video together.',
      }));
      return;
    }
    setPreparing(true);
    try {
      const { source, video } = await api.uploadVideo(pick.video, pick.still);
      onAdd([{ source, ...(video ? { video } : {}) }]);
      announce(video?.kind === 'live' ? 'Live Photo added' : 'Video added');
    } catch (err) {
      setErrors((e) => ({
        ...e,
        imageUrl: `${pick.video.name}: ${err instanceof Error ? err.message : 'couldn’t upload'}`,
      }));
    } finally {
      setPreparing(false);
    }
  };

  const upload = async (files: File[]) => {
    const { take, leftOut } = filesThatFit(files, room.max - images.length, room.holds);
    setErrors({ ...errors, imageUrl: leftOut ?? undefined });
    setUploading((n) => n + take.length);
    const added: ImageInput[] = [];
    for (const file of take) {
      try {
        const { source } = await api.uploadImage(file);
        added.push({ source });
      } catch (err) {
        setErrors((e) => ({
          ...e,
          imageUrl: [
            e.imageUrl,
            `${file.name}: ${err instanceof Error ? err.message : 'couldn’t upload'}`,
          ]
            .filter(Boolean)
            .join(' '),
        }));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (added.length > 0) {
      onAdd(added);
      announce(
        added.length === 1 ? 'Photograph added' : `${String(added.length)} photographs added`,
      );
    }
  };
  const keys = photoKeys(images);
  const reorderImages = useReorder(keys, (order) => {
    onChange(order.flatMap((key) => inputs[keys.indexOf(key)] ?? []));
  });

  const err = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${idPrefix}${key}-error`}>
        {errors[key]}
      </p>
    ) : null;
  const invalid = (key: string) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${idPrefix}${key}-error` } : {};
  const urlsOn = settings.imageSources.urls;
  const uploadsOn = settings.imageSources.uploads;
  const libraryOn = settings.imageSources.library;
  // Search results are shown from the provider's own address, so they need URLs on.
  const searchOn = urlsOn && photoProviders.length > 0;
  const editing = editingImage === null ? undefined : inputs[editingImage];

  return (
    <>
      {images.length > 0 ? (
        <ul className="images" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {images.map((image, i) => (
            <li key={keys[i]} className="img" {...reorderImages.itemProps(keys[i] ?? '')}>
              <button
                type="button"
                className="open"
                aria-label={`${imageLabel(image)} ${String(i + 1)}${image.video ? `, ${videoBadge(image.video)}` : ''}${image.alt ? `: ${image.alt}` : ''}. Edit details`}
                onClick={() => setEditingImage(i)}
              >
                <Photo src={mediaUrl(image.source, 640)} alt="" />
                {image.video && <span className="img-badge">{videoBadge(image.video)}</span>}
              </button>
              <button
                type="button"
                className="remove"
                aria-label={`Remove ${imageLabel(image).toLowerCase()} ${String(i + 1)}`}
                onClick={() => remove(i)}
                onKeyDown={(e) => {
                  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                    e.preventDefault();
                    reorderImages.move(keys[i] ?? '', e.key === 'ArrowLeft' ? -1 : 1);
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
          {empty}
        </p>
      )}
      {notice}
      {(uploadsOn || libraryOn || searchOn) && (
        <div className="image-sources">
          {uploadsOn && (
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
                type="button"
                className="btn btn-quiet"
                disabled={uploading > 0}
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="plus" />
                {uploading > 0 ? `Uploading ${String(uploading)}…` : 'Upload photographs'}
              </button>
            </>
          )}
          {uploadsOn && videoOn && (
            <>
              <input
                ref={videoInput}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm,image/jpeg,image/heic,image/heif,image/png"
                multiple
                hidden
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = '';
                  if (files.length > 0) void uploadVideo(files);
                }}
              />
              <button
                type="button"
                className="btn btn-quiet"
                disabled={preparing}
                aria-describedby={`${idPrefix}video-hint`}
                onClick={() => videoInput.current?.click()}
              >
                <Icon name="video" />
                {preparing ? 'Preparing video…' : 'Add a video or Live Photo'}
              </button>
            </>
          )}
          {libraryOn && (
            <button type="button" className="btn btn-quiet" onClick={() => setPicking(true)}>
              <Icon name="list" />
              Choose from the library
            </button>
          )}
          {searchOn && (
            <button type="button" className="btn btn-quiet" onClick={() => setSearching(true)}>
              <Icon name="image" />
              Search photographs
            </button>
          )}
        </div>
      )}
      {uploadsOn && videoOn && (
        <p className="hint" id={`${idPrefix}video-hint`} style={{ margin: 0 }}>
          A video of up to 20 seconds and 50 MB plays muted on a loop, after its first frame. For a
          Live Photo, choose the photo and its video together: it plays once as the moment comes
          into view.
        </p>
      )}
      {!urlsOn && err('imageUrl')}
      {urlsOn ? (
        <div className="field-group">
          <label className="lbl" htmlFor={`${idPrefix}image-url`}>
            Add a photograph from a URL
          </label>
          <div className="url-row">
            <input
              className="field"
              id={`${idPrefix}image-url`}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addImage();
                }
              }}
              {...invalid('imageUrl')}
            />
            <button type="button" className="btn btn-quiet" onClick={addImage}>
              <Icon name="plus" />
              Add
            </button>
          </div>
          {err('imageUrl')}
          {listError && (
            <p className="field-error" id={`${idPrefix}images-error`}>
              {listError}
            </p>
          )}
        </div>
      ) : (
        !uploadsOn &&
        !libraryOn && (
          <p className="hint" style={{ margin: 0 }}>
            Adding photographs is switched off on this server.
          </p>
        )
      )}
      {/* Kept out of any form around this list (deck settings), so their buttons never submit it. */}
      {createPortal(
        <>
          {editing && (
            <PhotoDialog
              image={editing}
              onClose={() => setEditingImage(null)}
              onSave={(next) => {
                onChange(inputs.map((img, n) => (n === editingImage ? next : img)));
                setEditingImage(null);
              }}
            />
          )}
          {searching && (
            <PhotoSearch
              providers={photoProviders}
              onClose={() => setSearching(false)}
              onPick={(picked) => {
                setSearching(false);
                onAdd(picked);
                announce(
                  picked.length === 1
                    ? 'Photograph added'
                    : `${String(picked.length)} photographs added`,
                );
              }}
            />
          )}
          {picking && (
            <LibraryPicker
              onClose={() => setPicking(false)}
              onPick={(picked) => {
                setPicking(false);
                onAdd(
                  picked.map((p) => ({
                    source: { kind: 'library', key: p.key },
                    ...(p.focus ? { focus: p.focus } : {}),
                    ...(p.alt ? { alt: p.alt } : {}),
                  })),
                );
              }}
            />
          )}
        </>,
        document.body,
      )}
    </>
  );
}
