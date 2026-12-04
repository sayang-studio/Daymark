import type { ImageSource } from '@daymark/core';

/** Where the app shows an image from: uploads and the library at the size it needs. */
export function mediaUrl(source: ImageSource, width = 1280): string {
  if (source.kind === 'url') return source.url;
  return `/media/${source.key.split('/').map(encodeURIComponent).join('/')}?w=${String(width)}`;
}
