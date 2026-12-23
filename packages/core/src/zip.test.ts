// Tests for the zip reader and writer.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { crc32, unzip, zip, ZipError } from './zip';

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A ZIP of one entry whose data is deflated: `packed` stands for `data`. */
function deflated(name: string, data: Uint8Array, packed: Uint8Array): Uint8Array {
  const stored = zip([{ name, data }]);
  const at = 30 + text(name).byteLength;
  // Rewrite the one entry as deflated: method 8 and the packed size, local and central.
  const head = stored.subarray(0, at);
  const tail = stored.subarray(at + data.byteLength);
  const out = new Uint8Array(head.byteLength + packed.byteLength + tail.byteLength);
  out.set(head, 0);
  out.set(packed, head.byteLength);
  out.set(tail, head.byteLength + packed.byteLength);
  const view = new DataView(out.buffer);
  view.setUint16(8, 8, true);
  view.setUint32(18, packed.byteLength, true);
  const central = head.byteLength + packed.byteLength;
  view.setUint16(central + 10, 8, true);
  view.setUint32(central + 20, packed.byteLength, true);
  view.setUint32(out.byteLength - 22 + 16, central, true);
  return out;
}

/** Sets the unpacked size the directory claims for a one-entry archive. */
function claim(archive: Uint8Array, size: number): Uint8Array {
  const view = new DataView(archive.buffer);
  view.setUint32(view.getUint32(archive.byteLength - 22 + 16, true) + 24, size, true);
  return archive;
}

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(text('123456789'))).toBe(0xcbf43926);
  });

  it('reads back what it writes, names in UTF-8', async () => {
    const bytes = zip([
      { name: 'deck.json', data: text('{"format":"daymark.deck"}') },
      { name: 'images/snø.webp', data: new Uint8Array([1, 2, 3]) },
    ]);
    const files = await unzip(bytes);
    expect([...files.keys()]).toEqual(['deck.json', 'images/snø.webp']);
    expect(read(files.get('deck.json'))).toBe('{"format":"daymark.deck"}');
    expect([...(files.get('images/snø.webp') ?? [])]).toEqual([1, 2, 3]);
  });

  it('reads deflated entries, as other tools write them', async () => {
    const original = text('Counting down '.repeat(50));
    const out = deflated('a.txt', original, await deflateRaw(original));
    expect(read((await unzip(out)).get('a.txt'))).toBe(read(original));
  });

  it('refuses what isn’t a ZIP, damage and archives over the limits', async () => {
    await expect(unzip(text('hello'))).rejects.toBeInstanceOf(ZipError);
    const bytes = zip([
      { name: 'a', data: text('aaaa') },
      { name: 'b', data: text('bbbb') },
    ]);
    await expect(unzip(bytes, { maxEntries: 1, maxBytes: 100 })).rejects.toThrow(/too many/);
    await expect(unzip(bytes, { maxEntries: 5, maxBytes: 6 })).rejects.toThrow(/too much/);
    const broken = bytes.slice();
    broken[31] = 0x7a; // the first byte of “a”'s data
    await expect(unzip(broken)).rejects.toThrow(/damaged/);
    // Data that claims to be deflated but isn't.
    const fake = zip([{ name: 'a', data: text('not deflate at all') }]);
    const view = new DataView(fake.buffer);
    view.setUint16(8, 8, true);
    view.setUint16(30 + 1 + 18 + 10, 8, true);
    await expect(unzip(fake)).rejects.toBeInstanceOf(ZipError);
  });

  it('unpacks only the files picked', async () => {
    const bytes = zip([
      { name: 'deck.json', data: text('{}') },
      { name: 'junk', data: text('x'.repeat(100)) },
    ]);
    const files = await unzip(bytes, { maxEntries: 5, maxBytes: 10 }, (n) => n === 'deck.json');
    expect([...files.keys()]).toEqual(['deck.json']);
  });

  it('refuses a claim no deflated data could keep, before making room for it', async () => {
    const data = text('a'.repeat(5000));
    const packed = await deflateRaw(data);
    const liar = claim(deflated('a', data, packed), 150 * 1024 * 1024);
    const room = vi.spyOn(globalThis, 'Uint8Array');
    await expect(unzip(liar)).rejects.toThrow(/damaged/);
    const asked = (room.mock.calls as unknown[][]).map(([n]) => n);
    expect(asked.filter((n) => typeof n === 'number' && n > 1e6)).toEqual([]);
    room.mockRestore();
  });

  it('holds deflated files to a limit of their own, all together', async () => {
    const data = text('b'.repeat(600));
    const archive = deflated('b', data, await deflateRaw(data));
    const limits = { maxEntries: 5, maxBytes: 10_000 };
    expect((await unzip(archive, { ...limits, maxInflated: 600 })).size).toBe(1);
    await expect(unzip(archive, { ...limits, maxInflated: 599 })).rejects.toThrow(/too much/);
    // Files stored as they are take no room beyond the archive, so they don't count.
    const stored = zip([{ name: 'b', data }]);
    expect((await unzip(stored, { ...limits, maxInflated: 0 })).size).toBe(1);
  });
});

describe('without DecompressionStream, as in the Android app', () => {
  afterEach(() => void vi.unstubAllGlobals());

  /** Words and numbers that repeat here and there, near and far: every kind of code gets used. */
  function varied(length: number): Uint8Array {
    const out = new Uint8Array(length);
    let seed = 7;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const back = seed % 30_000;
      out[i] = i > back && seed % 7 > 1 ? (out[i - back] ?? 0) : seed >> 16;
      if (i > 300 && seed % 97 === 0) {
        for (let n = 0; n < 258 && i + 1 < length; n++) out[++i] = out[i - 299] ?? 0;
      }
    }
    return out;
  }
  const open = async (data: Uint8Array, packed: Uint8Array) => {
    vi.stubGlobal('DecompressionStream', undefined);
    return (await unzip(deflated('a', data, packed))).get('a');
  };

  it('reads short and long files, with codes fixed and made for them', async () => {
    for (const data of [
      new Uint8Array(0),
      text('a'),
      text('Counting down '.repeat(50)),
      new Uint8Array(300_000),
      varied(200_000),
    ]) {
      const got = await open(data, await deflateRaw(data));
      expect(got?.byteLength).toBe(data.byteLength);
      expect(crc32(got ?? text('no'))).toBe(crc32(data));
    }
  });

  it('reads data deflate kept as it was, in several blocks', async () => {
    const data = text('snow');
    // Two stored blocks: not the last with “sn”, the last with “ow”.
    const packed = new Uint8Array([
      ...[0, 2, 0, 0xfd, 0xff, 0x73, 0x6e],
      ...[1, 2, 0, 0xfd, 0xff, 0x6f, 0x77],
    ]);
    expect(read(await open(data, packed))).toBe('snow');
  });

  it('refuses damaged data, cut short, or longer than it claims, and always ends', async () => {
    const data = varied(20_000);
    const packed = await deflateRaw(data);
    await expect(open(data, packed.subarray(0, 5000))).rejects.toBeInstanceOf(ZipError);
    await expect(open(data.subarray(0, 19_999), packed)).rejects.toBeInstanceOf(ZipError);
    await expect(open(varied(20_001), packed)).rejects.toBeInstanceOf(ZipError);
    for (let i = 0; i < 300; i++) {
      const bad = packed.slice();
      bad[(i * 37) % bad.length] = (bad[(i * 37) % bad.length] ?? 0) ^ (1 << (i % 8));
      await expect(open(data, bad)).rejects.toBeInstanceOf(ZipError);
    }
    // A block of the kind that doesn't exist, and a match from before the beginning.
    await expect(open(text('a'), new Uint8Array([7]))).rejects.toBeInstanceOf(ZipError);
    await expect(open(text('abc'), new Uint8Array([3, 2, 0]))).rejects.toBeInstanceOf(ZipError);
  });
});
