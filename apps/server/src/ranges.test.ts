// Tests for byte ranges on the landing video.
import { describe, expect, it } from 'vitest';

import { withRange } from './ranges';

const file = () =>
  new Response(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), {
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': '10' },
  });
const bytes = async (res: Response) => [...new Uint8Array(await res.arrayBuffer())];

describe('byte ranges for the landing video', () => {
  it('answers the first two bytes Safari asks for with 206', async () => {
    const res = await withRange(file(), 'bytes=0-1');
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-1/10');
    expect(res.headers.get('Content-Length')).toBe('2');
    expect(res.headers.get('Content-Type')).toBe('video/mp4');
    expect(await bytes(res)).toEqual([0, 1]);
  });

  it('serves open and suffix ranges, clamped to the file', async () => {
    expect(await bytes(await withRange(file(), 'bytes=7-'))).toEqual([7, 8, 9]);
    expect(await bytes(await withRange(file(), 'bytes=-3'))).toEqual([7, 8, 9]);
    expect(await bytes(await withRange(file(), 'bytes=8-99'))).toEqual([8, 9]);
  });

  it('refuses a range past the end and sends the whole file without one', async () => {
    const past = await withRange(file(), 'bytes=10-12');
    expect(past.status).toBe(416);
    expect(past.headers.get('Content-Range')).toBe('bytes */10');
    const whole = await withRange(file(), null);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('Accept-Ranges')).toBe('bytes');
    expect(await bytes(whole)).toHaveLength(10);
    expect((await withRange(file(), 'bytes=0-1,4-5')).status).toBe(200);
  });

  it('passes a missing file through', async () => {
    const res = await withRange(new Response('Not found', { status: 404 }), 'bytes=0-1');
    expect(res.status).toBe(404);
  });
});
