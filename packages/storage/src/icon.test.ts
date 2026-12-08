// Tests for deck icons.
import { describe, expect, it } from 'vitest';

import { squareCrop } from './icon';

describe('squareCrop', () => {
  it('cuts a landscape photograph around its focus point', () => {
    // 2000 × 1000 scaled to cover 512: 1024 × 512, focus at three quarters across.
    expect(squareCrop(2000, 1000, { x: 0.75, y: 0.5 }, 512)).toEqual({
      width: 1024,
      height: 512,
      left: 512,
      top: 0,
    });
  });

  it('keeps the square inside the photograph near an edge', () => {
    expect(squareCrop(1000, 3000, { x: 0.5, y: 0 }, 192)).toEqual({
      width: 192,
      height: 576,
      left: 0,
      top: 0,
    });
    expect(squareCrop(1000, 3000, { x: 0.5, y: 1 }, 192).top).toBe(576 - 192);
  });

  it('centres a square photograph', () => {
    expect(squareCrop(800, 800, { x: 0.5, y: 0.5 }, 180)).toEqual({
      width: 180,
      height: 180,
      left: 0,
      top: 0,
    });
  });
});

describe('sharpIconRenderer', () => {
  it('paints a square PNG of the asked size from the focus point', async () => {
    const { default: sharp } = await import('sharp');
    const { sharpIconRenderer } = await import('./sharp');
    // Left half red, right half blue; the focus on the right gives a blue icon.
    const photo = await sharp({
      create: { width: 400, height: 200, channels: 3, background: '#ff0000' },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 200, height: 200, channels: 3, background: '#0000ff' },
          })
            .png()
            .toBuffer(),
          left: 200,
          top: 0,
        },
      ])
      .jpeg()
      .toBuffer();
    const icon = await sharpIconRenderer(new Uint8Array(photo), { x: 1, y: 0.5 }, 192);
    const meta = await sharp(icon).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 192, 192]);
    const { dominant } = await sharp(icon).stats();
    expect(dominant.b).toBeGreaterThan(200);
    expect(dominant.r).toBeLessThan(50);
  });
});
