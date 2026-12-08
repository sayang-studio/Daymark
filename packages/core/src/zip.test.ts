// Tests for the zip reader and writer.
import { describe, expect, it } from 'vitest';

import { crc32, unzip, zip, ZipError } from './zip';

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
    const stored = zip([{ name: 'a.txt', data: original }]);
    const packed = await deflateRaw(original);
    // Rewrite the one entry as deflated: method 8 and the packed size, local and central.
    const head = stored.subarray(0, 30 + 5);
    const tail = stored.subarray(30 + 5 + original.byteLength);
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
});
