// Pictures made in the test, so no photograph (and nobody's likeness) is checked in.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';

const RED = { r: 200, g: 40, b: 40 };
const BLUE = { r: 40, g: 60, b: 200 };

/**
 * A JPEG stored landscape (600 × 400, red above, blue below) with EXIF orientation 6, as a phone
 * held upright writes it. Shown the right way up it is portrait, 400 × 600, red on the right.
 */
export async function portraitJpegWithExif(): Promise<Buffer> {
  const half = (colour: typeof RED) =>
    sharp({ create: { width: 600, height: 200, channels: 3, background: colour } })
      .png()
      .toBuffer();
  return sharp({ create: { width: 600, height: 400, channels: 3, background: BLUE } })
    .composite([{ input: await half(RED), top: 0, left: 0 }])
    .jpeg({ quality: 90 })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

/** A plain landscape PNG in one colour. */
export function landscapePng(): Promise<Buffer> {
  return sharp({ create: { width: 800, height: 450, channels: 3, background: BLUE } })
    .png()
    .toBuffer();
}

/** Width, height and the colour at a point given as fractions of the picture. */
export async function inspect(bytes: Buffer, x: number, y: number) {
  const image = sharp(bytes);
  const { width = 0, height = 0, orientation } = await image.metadata();
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (Math.floor(y * height) * info.width + Math.floor(x * width)) * info.channels;
  return {
    width,
    height,
    orientation,
    r: data[at] ?? 0,
    g: data[at + 1] ?? 0,
    b: data[at + 2] ?? 0,
  };
}

/**
 * A short test clip made by ffmpeg from its own test pattern, or null where the machine has no
 * ffmpeg (video backgrounds, M27, are off there too).
 */
export function testClip(seconds = 3): Buffer | null {
  const dir = mkdtempSync(join(tmpdir(), 'daymark-clip-'));
  try {
    const out = join(dir, 'clip.mp4');
    const made = spawnSync('ffmpeg', [
      ...[
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc=size=640x360:rate=15:duration=${String(seconds)}`,
      ],
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
    ]);
    return made.status === 0 ? readFileSync(out) : null;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
