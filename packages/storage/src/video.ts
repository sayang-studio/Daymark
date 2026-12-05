// Videos as moment backgrounds (M27): the stored sizes, where they live beside their poster, and
// a reader for the MP4 and QuickTime headers, which tell a clip's length without decoding it.
import { MAX_VIDEO_SECONDS, VIDEO_SIZES, type Video } from '@daymark/core';

/** Video uploads larger than this are refused before anything reads them. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export type VideoSize = (typeof VIDEO_SIZES)[number];
export type VideoFormat = Video['formats'][number];

export const VIDEO_TYPES: Record<VideoFormat, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
};

export class VideoError extends Error {}

export type PreparedVideo = {
  /** The clip's size as it plays, turned upright. */
  width: number;
  height: number;
  seconds: number;
  /** A still from the clip (JPEG or PNG), to store as the image the video is the poster of. */
  poster: Uint8Array;
  renditions: { size: VideoSize; format: VideoFormat; body: Uint8Array }[];
};

/** Turns an uploaded clip into its stored sizes and a poster; throws `VideoError` for one it can't use. */
export type VideoPreparer = (input: Uint8Array, kind: Video['kind']) => Promise<PreparedVideo>;

/** The key of one stored size of a video, beside the WebP sizes of its poster. */
export const videoKey = (key: string, size: VideoSize, format: VideoFormat) =>
  `${key}/${String(size)}.${format}`;

/** Every key a video can have under its poster's key, for deleting it. */
export const videoKeys = (key: string) =>
  VIDEO_SIZES.flatMap((size) =>
    (Object.keys(VIDEO_TYPES) as VideoFormat[]).map((format) => videoKey(key, size, format)),
  );

/** The sizes to make of a clip whose longest side is `longEdge`: never enlarged, at least one. */
export function videoSizes(longEdge: number): VideoSize[] {
  const fits = VIDEO_SIZES.filter((size) => size <= longEdge);
  return fits.length > 0 ? fits : [VIDEO_SIZES[0]];
}

/** The pixel size of `size` for a clip of `width` × `height`, even on both sides as encoders want. */
export function scaledTo(width: number, height: number, size: number) {
  const scale = Math.min(1, size / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** The stored size closest above `wanted`, or the largest that exists. */
export function pickVideoSize(wanted: number, sizes: readonly VideoSize[]): VideoSize | null {
  const sorted = [...sizes].sort((a, b) => a - b);
  return sorted.find((s) => s >= wanted) ?? sorted[sorted.length - 1] ?? null;
}

/** What kind of container a file starts like: MP4 or QuickTime, WebM or Matroska, or neither. */
export function containerOf(bytes: Uint8Array): 'mp4' | 'webm' | null {
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') return 'mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf) {
    return bytes[3] === 0xa3 ? 'webm' : null;
  }
  return null;
}

/** Clips larger than this on their longest side (4K is 3840) are refused before converting. */
export const MAX_VIDEO_EDGE = 4096;

/** Throws `VideoError` unless the clip is at most `MAX_VIDEO_SECONDS` long (half a second of grace). */
export function checkLength(seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new VideoError('This video seems to be empty');
  }
  if (seconds > MAX_VIDEO_SECONDS + 0.5) {
    throw new VideoError(`The video is longer than ${String(MAX_VIDEO_SECONDS)} seconds`);
  }
}

export type Mp4Info = { seconds: number; width: number; height: number };

/**
 * Reads an MP4 or QuickTime file's length and picture size from its `moov` box: the movie
 * header's duration, and the first track with a picture, turned as its matrix says (a phone held
 * upright records sideways and says so here). Null when the file has no such header.
 */
export function mp4Info(bytes: Uint8Array): Mp4Info | null {
  try {
    return readMp4(bytes);
  } catch {
    // A header cut short or made up reads past its end: not a file Daymark can use.
    return null;
  }
}

function readMp4(bytes: Uint8Array): Mp4Info | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moov = boxes(view, 0, bytes.length).find((b) => b.type === 'moov');
  if (!moov) return null;
  const inside = boxes(view, moov.start, moov.end);
  const mvhd = inside.find((b) => b.type === 'mvhd');
  if (!mvhd || mvhd.end - mvhd.start < 32) return null;
  const v1 = view.getUint8(mvhd.start) === 1;
  const timescale = view.getUint32(mvhd.start + (v1 ? 20 : 12));
  const duration = v1
    ? Number(view.getBigUint64(mvhd.start + 24))
    : view.getUint32(mvhd.start + 16);
  if (!timescale) return null;
  for (const trak of inside.filter((b) => b.type === 'trak')) {
    const tkhd = boxes(view, trak.start, trak.end).find((b) => b.type === 'tkhd');
    if (!tkhd) continue;
    const t1 = view.getUint8(tkhd.start) === 1;
    const matrix = tkhd.start + (t1 ? 52 : 40);
    if (matrix + 44 > tkhd.end) continue;
    const width = view.getUint32(matrix + 36) / 65536;
    const height = view.getUint32(matrix + 40) / 65536;
    if (!width || !height) continue;
    // A quarter turn has a = 0 and b = ±1 in the matrix's first row.
    const sideways = view.getInt32(matrix) === 0 && Math.abs(view.getInt32(matrix + 4)) === 65536;
    return {
      seconds: duration / timescale,
      width: Math.round(sideways ? height : width),
      height: Math.round(sideways ? width : height),
    };
  }
  return null;
}

type Box = { type: string; start: number; end: number };

/** The boxes between `from` and `to`, each with where its content starts and ends. */
function boxes(view: DataView, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to && found.length < 1000) {
    let size = view.getUint32(at);
    const type = ascii(
      new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
      at + 4,
      at + 8,
    );
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) break;
    found.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return found;
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}
