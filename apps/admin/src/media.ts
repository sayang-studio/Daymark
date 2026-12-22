// Image addresses for the management app, and sorting picked files into a video and its still.
import type { ImageSource } from '@daymark/core';

/** Where the app shows an image from: uploads and the library at the size it needs. */
export function mediaUrl(source: ImageSource, width = 1280): string {
  if (source.kind === 'url') return source.url;
  return `/media/${source.key.split('/').map(encodeURIComponent).join('/')}?w=${String(width)}`;
}

/**
 * A key for each photograph that stays with it when the list is put in another order. Its id
 * doesn't: the server gives new ones on every save, and until then the editor keeps them by place.
 */
export function photoKeys(images: readonly { source: ImageSource }[]): string[] {
  const seen = new Map<string, number>();
  return images.map(({ source }) => {
    const at = source.kind === 'url' ? source.url : source.key;
    const nth = (seen.get(at) ?? 0) + 1;
    seen.set(at, nth);
    return nth === 1 ? at : `${at} ${String(nth)}`;
  });
}

/** The files there is room for, and a sentence naming the rest, so nobody has to find them. */
export function filesThatFit(
  files: readonly File[],
  room: number,
  /** What the place holds, such as “A moment holds at most 20 photographs”. */
  holds: string,
): { take: File[]; leftOut: string | null } {
  const take = files.slice(0, Math.max(0, room));
  const rest = files.slice(take.length).map((f) => f.name);
  if (rest.length === 0) return { take, leftOut: null };
  // A folder's worth of names would bury the page; the first few say where the rest begins.
  const named = rest.length > 6 ? [...rest.slice(0, 5), `${String(rest.length - 5)} more`] : rest;
  const last = named.pop() ?? '';
  const names = named.length > 0 ? `${named.join(', ')} and ${last}` : last;
  return { take, leftOut: `${holds}. Left out: ${names}.` };
}

/** Splits picked files into a clip and, for a Live Photo, its still; null when they don't fit. */
export function videoPick(files: readonly File[]): { video: File; still?: File } | null {
  const videos = files.filter(
    (f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(f.name),
  );
  const stills = files.filter((f) => !videos.includes(f));
  const [video] = videos;
  if (!video || videos.length > 1 || stills.length > 1) return null;
  return stills[0] ? { video, still: stills[0] } : { video };
}
