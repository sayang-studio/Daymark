// Video backgrounds on Cloudflare Workers (M27), where ffmpeg can't run: the Media
// Transformations binding makes the MP4 sizes and the poster frame. It makes no WebM, so a deck
// on Workers plays H.264, which every browser does.
import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_EDGE,
  VideoError,
  checkLength,
  containerOf,
  mp4Info,
  videoSizes,
  type PreparedVideo,
  type VideoPreparer,
} from '@daymark/storage';

type MediaResult = { response(): Promise<Response> };

type MediaTransformer = {
  transform(options: {
    width?: number;
    height?: number;
    fit?: 'contain' | 'scale-down' | 'cover';
  }): MediaTransformer;
  output(options: {
    mode: 'video' | 'frame';
    time?: string;
    duration?: string;
    format?: 'jpg' | 'png';
    audio?: boolean;
  }): MediaResult | Promise<MediaResult>;
};

/** The part of the Media Transformations binding Daymark uses. */
export type MediaBinding = { input(stream: ReadableStream<Uint8Array>): MediaTransformer };

const stream = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream();

async function bytesOf(result: MediaResult | Promise<MediaResult>): Promise<Uint8Array> {
  const response = await (await result).response();
  if (!response.ok) throw new Error(`Media answered ${String(response.status)}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function mediaPreparer(media: MediaBinding): VideoPreparer {
  return async (input, kind) => {
    if (input.byteLength > MAX_VIDEO_BYTES) throw new VideoError('The video is larger than 50 MB');
    // The binding reads MP4 and QuickTime; its header tells the length without decoding it.
    const info = containerOf(input) === 'mp4' ? mp4Info(input) : null;
    if (!info) {
      throw new VideoError('This file isn’t a video Daymark can read here (use MP4 or MOV)');
    }
    checkLength(info.seconds);
    if (Math.max(info.width, info.height) > MAX_VIDEO_EDGE) {
      throw new VideoError('The video is larger than 4K');
    }
    const duration = `${String(Math.max(1, Math.ceil(info.seconds)))}s`;
    try {
      const renditions: PreparedVideo['renditions'] = [];
      for (const size of videoSizes(Math.max(info.width, info.height))) {
        const body = await bytesOf(
          media
            .input(stream(input))
            .transform({ width: size, height: size, fit: 'scale-down' })
            .output({ mode: 'video', audio: false, duration }),
        );
        renditions.push({ size, format: 'mp4', body });
      }
      const at = kind === 'live' ? info.seconds / 2 : 0;
      const poster = await bytesOf(
        media
          .input(stream(input))
          .output({ mode: 'frame', time: `${at.toFixed(1)}s`, format: 'jpg' }),
      );
      return { ...info, poster, renditions };
    } catch (err) {
      if (err instanceof VideoError) throw err;
      throw new VideoError('Cloudflare couldn’t convert this video');
    }
  };
}
