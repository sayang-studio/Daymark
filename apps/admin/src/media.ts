// Image addresses for the management app, and sorting picked files into a video and its still.
import type { ImageSource } from '@daymark/core';

/** Where the app shows an image from: uploads and the library at the size it needs. */
export function mediaUrl(source: ImageSource, width = 1280): string {
  if (source.kind === 'url') return source.url;
  return `/media/${source.key.split('/').map(encodeURIComponent).join('/')}?w=${String(width)}`;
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
