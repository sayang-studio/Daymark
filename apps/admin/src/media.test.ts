// Tests for picked files: a clip and its still (M27), and those there is no room for.
import { describe, expect, it } from 'vitest';

import { filesThatFit, mediaUrl, photoKeys, videoPick } from './media';

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('videoPick (M27)', () => {
  it('takes one clip as a loop, and a clip with its still as a Live Photo', () => {
    const clip = file('waves.mp4', 'video/mp4');
    expect(videoPick([clip])).toEqual({ video: clip });
    const live = file('IMG_0001.MOV', '');
    const still = file('IMG_0001.HEIC', 'image/heic');
    expect(videoPick([still, live])).toEqual({ video: live, still });
  });

  it('refuses no clip, two clips or two stills', () => {
    expect(videoPick([file('a.jpg', 'image/jpeg')])).toBeNull();
    expect(videoPick([file('a.mp4', 'video/mp4'), file('b.webm', 'video/webm')])).toBeNull();
    expect(
      videoPick([
        file('a.mov', 'video/quicktime'),
        file('a.jpg', 'image/jpeg'),
        file('b.jpg', 'image/jpeg'),
      ]),
    ).toBeNull();
  });

  it('points at the stored size', () => {
    expect(mediaUrl({ kind: 'upload', key: 'uploads/u/a b' }, 640)).toBe(
      '/media/uploads/u/a%20b?w=640',
    );
  });
});

describe('filesThatFit', () => {
  const HOLDS = 'A memory holds at most 40 photos';
  const files = (n: number) =>
    Array.from({ length: n }, (_, i) => file(`day-${String(i + 1)}.jpg`, 'image/jpeg'));

  it('takes them all when there is room', () => {
    const chosen = files(3);
    expect(filesThatFit(chosen, 3, HOLDS)).toEqual({ take: chosen, leftOut: null });
  });

  it('names the ones left out', () => {
    const { take, leftOut } = filesThatFit(files(4), 2, HOLDS);
    expect(take.map((f) => f.name)).toEqual(['day-1.jpg', 'day-2.jpg']);
    expect(leftOut).toBe(`${HOLDS}. Left out: day-3.jpg and day-4.jpg.`);
    expect(filesThatFit(files(1), 0, HOLDS).leftOut).toBe(`${HOLDS}. Left out: day-1.jpg.`);
  });

  it('keeps a long list short', () => {
    expect(filesThatFit(files(12), 0, HOLDS).leftOut).toBe(
      `${HOLDS}. Left out: day-1.jpg, day-2.jpg, day-3.jpg, day-4.jpg, day-5.jpg and 7 more.`,
    );
  });
});

describe('photoKeys', () => {
  it('stay with a photograph in any order, and tell two of the same apart', () => {
    const a = { source: { kind: 'url' as const, url: 'https://example.com/a.jpg' } };
    const b = { source: { kind: 'upload' as const, key: 'uploads/u/b' } };
    expect(photoKeys([a, b])).toEqual(photoKeys([b, a]).reverse());
    expect(new Set(photoKeys([a, a, b])).size).toBe(3);
  });
});
