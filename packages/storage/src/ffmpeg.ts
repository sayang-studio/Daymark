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

/**
 * What a found `ffmpeg` can make: H.264 always; WebM (VP9) when it was built with libvpx, and HDR
 * clips in ordinary colours when it has zimg (`zscale`), as the Docker image's does.
 */
export type Ffmpeg = { ffmpeg: string; ffprobe: string; webm: boolean; toneMap: boolean };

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
    const filters = await run(ffmpeg, ['-hide_banner', '-filters'], 10_000);
    return {
      ffmpeg,
      ffprobe: probe,
      webm: /\blibvpx-vp9\b/.test(encoders),
      toneMap: /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters),
    };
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
    color_transfer?: string;
    color_primaries?: string;
    color_space?: string;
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

/** How HDR clips say so: HLG (an iPhone's) and PQ. */
const HDR = new Set(['arib-std-b67', 'smpte2084']);

/**
 * HDR to the ordinary colours the stored H.264 is shown in; left as it is, it looks washed out.
 * Measured on grey bars: 203 nits, HDR's reference white, comes out near white, and faces and
 * shadows keep their brightness.
 */
const TONE_MAP = [
  'zscale=t=linear:npl=203',
  'format=gbrpf32le',
  'zscale=p=bt709',
  'tonemap=tonemap=mobius:param=0.5:desat=0',
  'zscale=t=bt709:m=bt709:r=tv',
  'format=yuv420p',
].join(',');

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
            'stream=width,height,avg_frame_rate,r_frame_rate,color_transfer,color_primaries,color_space:stream_tags=rotate:stream_side_data=rotation',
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

      // Only a clip that names all its colours, as phones' do: the filter stops at one that doesn't.
      const hdr =
        found.toneMap &&
        HDR.has(stream.color_transfer ?? '') &&
        stream.color_primaries === 'bt2020' &&
        stream.color_space === 'bt2020nc';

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
              ...[
                '-vf',
                `scale=${String(scaled.width)}:${String(scaled.height)}${fps}${hdr ? `,${TONE_MAP}` : ''}`,
              ],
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
          ...['-map', '0:v:0', ...(hdr ? ['-vf', TONE_MAP] : [])],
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
