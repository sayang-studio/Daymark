// Video on Node with the `ffmpeg` program (M27), when the machine has it: kept apart from the rest
// of the package, like sharp, so a bundle for Workers never loads `node:child_process`.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_EDGE,
  VideoError,
  containerOf,
  checkLength,
  scaledTo,
  videoSizes,
  type PreparedVideo,
  type VideoFormat,
  type VideoPreparer,
} from './video';

/** What a found `ffmpeg` can make: H.264 always; WebM (VP9) when it was built with libvpx. */
export type Ffmpeg = { ffmpeg: string; ffprobe: string; webm: boolean };

const run = (file: string, args: string[], timeout: number) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

/**
 * Looks for `ffmpeg` (a name on the PATH or a full path) and the `ffprobe` beside it; null when
 * either is missing or can't encode H.264, and video uploads stay off.
 */
export async function findFfmpeg(ffmpeg = 'ffmpeg'): Promise<Ffmpeg | null> {
  const probe = basename(ffmpeg) === ffmpeg ? 'ffprobe' : join(dirname(ffmpeg), 'ffprobe');
  try {
    const encoders = await run(ffmpeg, ['-hide_banner', '-encoders'], 10_000);
    await run(probe, ['-version'], 10_000);
    if (!/\blibx264\b/.test(encoders)) return null;
    return { ffmpeg, ffprobe: probe, webm: /\blibvpx-vp9\b/.test(encoders) };
  } catch {
    return null;
  }
}

type Probe = {
  streams?: {
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    tags?: { rotate?: string };
    side_data_list?: { rotation?: number }[];
  }[];
  format?: { duration?: string };
};

/** Stored clips play at no more than this many frames a second: smaller files, same look. */
export const MAX_VIDEO_FPS = 30;

/** ffprobe's "num/den" rate as a number, or null for "0/0" and the like. */
export function frameRate(value: string | undefined): number | null {
  const [num, den] = (value ?? '').split('/').map(Number);
  const rate = den === undefined ? num : (num ?? NaN) / den;
  return rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null;
}

const ENCODE: Record<VideoFormat, string[]> = {
  mp4: [
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-profile:v', 'high'],
    ...['-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  ],
  webm: [
    ...['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '36', '-deadline', 'good', '-cpu-used', '5'],
    ...['-row-mt', '1', '-pix_fmt', 'yuv420p'],
  ],
};

/**
 * Makes a clip's stored sizes as H.264 MP4 (and VP9 WebM when it can), without sound or
 * metadata (a phone's clip says where it was filmed), and a poster: the first frame of a loop,
 * or the middle of a Live Photo, where the photo itself was taken.
 */
export function ffmpegPreparer(found: Ffmpeg): VideoPreparer {
  return async (input, kind) => {
    if (input.byteLength > MAX_VIDEO_BYTES) throw new VideoError('The video is larger than 50 MB');
    // Only MP4, QuickTime and WebM, read as that and from the file alone: ffmpeg left to guess
    // could take an upload for a playlist that points at other files or hosts.
    const container = containerOf(input);
    if (!container) {
      throw new VideoError('This file isn’t a video Daymark can read (use MP4, MOV or WebM)');
    }
    const demuxer = ['-protocol_whitelist', 'file', '-f', container === 'mp4' ? 'mov' : 'matroska'];
    const dir = await mkdtemp(join(tmpdir(), 'daymark-video-'));
    try {
      const source = join(dir, 'source');
      await writeFile(source, input);
      const probed = await run(
        found.ffprobe,
        [
          ...['-v', 'error', '-select_streams', 'v:0'],
          ...[
            '-show_entries',
            'stream=width,height,avg_frame_rate,r_frame_rate:stream_tags=rotate:stream_side_data=rotation',
          ],
          ...['-show_entries', 'format=duration', '-of', 'json', ...demuxer, source],
        ],
        30_000,
      ).catch(() => null);
      const info = probed ? (JSON.parse(probed) as Probe) : null;
      const stream = info?.streams?.[0];
      if (!stream?.width || !stream.height) {
        throw new VideoError('This file isn’t a video Daymark can read (use MP4, MOV or WebM)');
      }
      const seconds = Number(info?.format?.duration);
      checkLength(seconds);
      const rotation =
        stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ??
        Number(stream.tags?.rotate ?? 0);
      const sideways = Math.abs(rotation) % 180 === 90;
      const width = sideways ? stream.height : stream.width;
      const height = sideways ? stream.width : stream.height;
      if (Math.max(width, height) > MAX_VIDEO_EDGE) {
        throw new VideoError('The video is larger than 4K');
      }

      // A slow-motion or 120 Hz clip is encoded at 30 frames a second, not at its own rate.
      const rate = frameRate(stream.avg_frame_rate) ?? frameRate(stream.r_frame_rate);
      const fps = rate !== null && rate > MAX_VIDEO_FPS ? `,fps=${String(MAX_VIDEO_FPS)}` : '';

      const formats: VideoFormat[] = found.webm ? ['mp4', 'webm'] : ['mp4'];
      const renditions: PreparedVideo['renditions'] = [];
      for (const size of videoSizes(Math.max(width, height))) {
        const scaled = scaledTo(width, height, size);
        for (const format of formats) {
          const out = join(dir, `${String(size)}.${format}`);
          await run(
            found.ffmpeg,
            [
              ...[
                '-y',
                '-v',
                'error',
                ...demuxer,
                '-i',
                source,
                '-map',
                '0:v:0',
                '-an',
                '-sn',
                '-dn',
              ],
              ...['-map_metadata', '-1', '-t', String(Math.min(seconds, 21))],
              ...['-vf', `scale=${String(scaled.width)}:${String(scaled.height)}${fps}`],
              ...ENCODE[format],
              out,
            ],
            300_000,
          ).catch(() => {
            throw new VideoError('Daymark couldn’t convert this video');
          });
          renditions.push({ size, format, body: new Uint8Array(await readFile(out)) });
        }
      }
      const poster = join(dir, 'poster.jpg');
      const at = kind === 'live' ? seconds / 2 : 0;
      await run(
        found.ffmpeg,
        [
          ...['-y', '-v', 'error', '-ss', at.toFixed(2), ...demuxer, '-i', source],
          ...['-map', '0:v:0'],
          ...['-frames:v', '1', '-map_metadata', '-1', '-q:v', '2', poster],
        ],
        60_000,
      ).catch(() => {
        throw new VideoError('Daymark couldn’t take a still from this video');
      });
      return { width, height, seconds, poster: new Uint8Array(await readFile(poster)), renditions };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
