// Tests for videoPick: a clip and its still from the picked files (M27).
import { describe, expect, it } from 'vitest';

import { mediaUrl, videoPick } from './media';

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
