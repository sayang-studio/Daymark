// Tests for video sizes, keys and frame rates.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { MAX_VIDEO_FPS, ffmpegPreparer, findFfmpeg, frameRate } from './ffmpeg';
import {
  VideoError,
  checkLength,
  containerOf,
  mp4Info,
  pickVideoSize,
  scaledTo,
  videoKey,
  videoKeys,
  videoSizes,
} from './video';

/** A box: a 32-bit size, a four-letter type, then its content. */
function box(type: string, ...content: Uint8Array[]): Uint8Array {
  const length = 8 + content.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(length);
  new DataView(out.buffer).setUint32(0, length);
  out.set(new TextEncoder().encode(type), 4);
  let at = 8;
  for (const c of content) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function mvhd(timescale: number, duration: number) {
  const b = new Uint8Array(100);
  const v = new DataView(b.buffer);
  v.setUint32(12, timescale);
  v.setUint32(16, duration);
  return box('mvhd', b);
}

function tkhd(width: number, height: number, sideways: boolean) {
  const b = new Uint8Array(84);
  const v = new DataView(b.buffer);
  // The matrix starts 40 bytes in: a, b, u, c, d, v, x, y, w.
  v.setInt32(40, sideways ? 0 : 65536);
  v.setInt32(44, sideways ? 65536 : 0);
  v.setInt32(52, sideways ? -65536 : 0);
  v.setInt32(56, sideways ? 0 : 65536);
  v.setUint32(76, width * 65536);
  v.setUint32(80, height * 65536);
  return box('tkhd', b);
}

const ftyp = box('ftyp', new TextEncoder().encode('isom\0\0\0\0isomavc1'));

describe('mp4Info', () => {
  it('reads the length and size of a clip, skipping a sound track', () => {
    const file = new Uint8Array([
      ...ftyp,
      ...box('mdat', new Uint8Array(32)),
      ...box(
        'moov',
        mvhd(600, 7200),
        box('trak', tkhd(0, 0, false)),
        box('trak', tkhd(1920, 1080, false)),
      ),
    ]);
    expect(containerOf(file)).toBe('mp4');
    expect(mp4Info(file)).toEqual({ seconds: 12, width: 1920, height: 1080 });
  });

  it('turns a clip filmed upright', () => {
    const file = new Uint8Array([
      ...ftyp,
      ...box('moov', mvhd(1000, 2500), box('trak', tkhd(1920, 1080, true))),
    ]);
    expect(mp4Info(file)).toEqual({ seconds: 2.5, width: 1080, height: 1920 });
  });

  it('gives null for a file without a movie header, or a broken one', () => {
    expect(mp4Info(new Uint8Array([...ftyp, ...box('mdat', new Uint8Array(8))]))).toBeNull();
    const broken = new Uint8Array([...ftyp, 0, 0, 0xff, 0xff, 0x6d, 0x6f, 0x6f, 0x76]);
    expect(mp4Info(broken)).toBeNull();
    // A movie header shorter than it claims to be reads past the end of its box.
    const short = box(
      'moov',
      box('mvhd', new Uint8Array(40)),
      box('trak', box('tkhd', new Uint8Array(8))),
    );
    expect(mp4Info(new Uint8Array([...ftyp, ...short]))).toBeNull();
    expect(containerOf(new TextEncoder().encode('<html>hello'))).toBeNull();
    expect(containerOf(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]))).toBe('webm');
  });
});

describe('sizes and keys', () => {
  it('never enlarges and always keeps one size', () => {
    expect(videoSizes(3840)).toEqual([960, 1920]);
    expect(videoSizes(1280)).toEqual([960]);
    expect(videoSizes(640)).toEqual([960]);
    expect(scaledTo(1080, 1920, 960)).toEqual({ width: 540, height: 960 });
    expect(scaledTo(641, 359, 960)).toEqual({ width: 642, height: 360 });
  });

  it('picks the size above the one wanted, else the largest there is', () => {
    expect(pickVideoSize(500, [960, 1920])).toBe(960);
    expect(pickVideoSize(1500, [960, 1920])).toBe(1920);
    expect(pickVideoSize(1500, [960])).toBe(960);
    expect(pickVideoSize(1500, [])).toBeNull();
  });

  it('keeps the clip beside its poster', () => {
    expect(videoKey('uploads/u1/abc', 960, 'mp4')).toBe('uploads/u1/abc/960.mp4');
    expect(videoKeys('k')).toEqual(['k/960.mp4', 'k/960.webm', 'k/1920.mp4', 'k/1920.webm']);
  });

  it('refuses a clip longer than twenty seconds', () => {
    expect(() => checkLength(20.4)).not.toThrow();
    expect(() => checkLength(21)).toThrow(VideoError);
    expect(() => checkLength(Number.NaN)).toThrow(VideoError);
  });
});

describe('frameRate (M46)', () => {
  it('reads ffprobe rates and refuses nonsense', () => {
    expect(frameRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(frameRate('240/1')).toBe(240);
    expect(frameRate('25')).toBe(25);
    expect(frameRate('0/0')).toBeNull();
    expect(frameRate(undefined)).toBeNull();
  });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** A clip made by ffmpeg from its test sources; MP4 needs a file it can go back in. */
function makeClip(args: string[]): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), 'daymark-clip-'));
  try {
    const out = join(dir, 'clip.mp4');
    spawnSync('ffmpeg', ['-v', 'error', ...args, '-movflags', '+faststart', out]);
    return new Uint8Array(readFileSync(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!hasFfmpeg)('ffmpegPreparer', () => {
  it('makes the sizes, drops sound and metadata, and takes a poster', async () => {
    const found = await findFfmpeg();
    expect(found).not.toBeNull();
    if (!found) return;
    const clip = makeClip([
      ...['-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=10:duration=2'],
      ...['-f', 'lavfi', '-i', 'sine=duration=2', '-shortest'],
      ...['-metadata', 'location=+55.6+012.5/', '-c:v', 'libx264', '-c:a', 'aac'],
    ]);
    expect(mp4Info(clip)?.seconds).toBeCloseTo(2, 0);
    const prepared = await ffmpegPreparer(found)(clip, 'live');
    expect(prepared).toMatchObject({ width: 1280, height: 720 });
    expect(prepared.seconds).toBeCloseTo(2, 0);
    expect(prepared.renditions.map((r) => `${String(r.size)}.${r.format}`)).toEqual(
      found.webm ? ['960.mp4', '960.webm'] : ['960.mp4'],
    );
    const mp4 = prepared.renditions[0]?.body ?? new Uint8Array();
    expect(mp4Info(mp4)).toMatchObject({ width: 960, height: 540 });
    const text = new TextDecoder('latin1').decode(mp4);
    expect(text).not.toContain('+55.6');
    expect(text).not.toContain('soun');
    expect((await sharp(prepared.poster).metadata()).width).toBe(1280);
  }, 60_000);

  it('encodes a 120 frames-a-second clip at 30 (M46)', async () => {
    const found = await findFfmpeg();
    if (!found) return;
    const clip = makeClip([
      ...['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=120:duration=1', '-c:v', 'libx264'],
    ]);
    const prepared = await ffmpegPreparer(found)(clip, 'loop');
    const dir = mkdtempSync(join(tmpdir(), 'daymark-fps-'));
    try {
      const out = join(dir, 'out.mp4');
      writeFileSync(out, prepared.renditions[0]?.body ?? new Uint8Array());
      const probed = spawnSync('ffprobe', [
        ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate'],
        ...['-of', 'csv=p=0', out],
      ]);
      expect(frameRate(probed.stdout.toString().trim())).toBeLessThanOrEqual(MAX_VIDEO_FPS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('turns an iPhone’s HDR clip into ordinary colours where ffmpeg can', async (ctx) => {
    const found = await findFfmpeg();
    if (!found?.toneMap) return ctx.skip();
    const clip = makeClip([
      ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=1', '-vf'],
      'zscale=tin=bt709:pin=bt709:min=bt709:t=arib-std-b67:p=bt2020:m=bt2020nc,format=yuv420p10le',
      ...['-c:v', 'libx264', '-color_trc', 'arib-std-b67', '-color_primaries', 'bt2020'],
      ...['-colorspace', 'bt2020nc'],
    ]);
    const prepared = await ffmpegPreparer(found)(clip, 'loop');
    const dir = mkdtempSync(join(tmpdir(), 'daymark-hdr-'));
    try {
      const out = join(dir, 'out.mp4');
      writeFileSync(out, prepared.renditions[0]?.body ?? new Uint8Array());
      const probed = spawnSync('ffprobe', [
        ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer'],
        ...['-of', 'csv=p=0', out],
      ]);
      expect(probed.stdout.toString().trim()).toBe('bt709');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('refuses a file that isn’t a video, and one that is too long', async () => {
    const found = await findFfmpeg();
    if (!found) return;
    await expect(
      ffmpegPreparer(found)(new TextEncoder().encode('not a video'), 'loop'),
    ).rejects.toThrow(VideoError);
    // A playlist that points at other files is never handed to ffmpeg to guess at.
    const playlist = new TextEncoder().encode(
      '#EXTM3U\n#EXT-X-TARGETDURATION:1\nfile:///etc/hosts\n',
    );
    await expect(ffmpegPreparer(found)(playlist, 'loop')).rejects.toThrow('isn’t a video');
    const long = makeClip([
      ...['-f', 'lavfi', '-i', 'color=size=64x64:rate=1:duration=25', '-c:v', 'libx264'],
    ]);
    await expect(ffmpegPreparer(found)(long, 'loop')).rejects.toThrow('longer than 20 seconds');
  }, 60_000);

  it('is not found where there is no such program', async () => {
    expect(await findFfmpeg('/nowhere/ffmpeg')).toBeNull();
  });
});
