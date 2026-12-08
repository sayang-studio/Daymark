// Tests for converting HEIC uploads (M6).
import { describe, expect, it } from 'vitest';

import { HEIC_ADVICE, isHeic, uploadable } from './heic';

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('HEIC uploads (M6)', () => {
  it('knows a HEIC still by its type or its name', () => {
    expect(isHeic(file('IMG_0001.HEIC', ''))).toBe(true);
    expect(isHeic(file('photo', 'image/heif'))).toBe(true);
    expect(isHeic(file('a.jpg', 'image/jpeg'))).toBe(false);
  });

  it('turns a HEIC still into a JPEG and leaves others alone', async () => {
    const jpeg = await uploadable(file('IMG_0001.HEIC', 'image/heic'), () =>
      Promise.resolve(new Blob(['jpeg'], { type: 'image/jpeg' })),
    );
    expect(jpeg.name).toBe('IMG_0001.jpg');
    expect(jpeg.type).toBe('image/jpeg');
    const png = file('a.png', 'image/png');
    expect(await uploadable(png, () => Promise.reject(new Error('unused')))).toBe(png);
  });

  it('says what to do when the browser can’t decode it', async () => {
    await expect(
      uploadable(file('IMG_0002.heic', 'image/heic'), () => Promise.reject(new Error('no'))),
    ).rejects.toThrow(HEIC_ADVICE);
  });
});
