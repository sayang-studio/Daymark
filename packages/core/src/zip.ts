// The export file is a plain ZIP. Written without compression (the photos are WebP already);
// read stored or deflated, so a deck re-zipped by hand still imports. No dependency: the format is
// small, `DecompressionStream` exists in Node, browsers and Workers alike, and `inflate.ts` stands in
// for it in the Android app.
import { inflateRaw, MAX_RATIO } from './inflate';

export type ZipEntry = { name: string; data: Uint8Array };

export class ZipError extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** A ZIP of the entries, stored as they are. */
export function zip(entries: readonly ZipEntry[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.byteLength;
    if (size >= 0xffffffff || offset >= 0xffffffff) throw new ZipError('The export is too large');
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.byteLength, true);
    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 20, true);
    head.setUint16(8, 0x0800, true);
    head.setUint32(16, crc, true);
    head.setUint32(20, size, true);
    head.setUint32(24, size, true);
    head.setUint16(28, name.byteLength, true);
    head.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, entry.data);
    central.push(new Uint8Array(head.buffer), name);
    offset += 30 + name.byteLength + size;
  }
  const centralSize = central.reduce((n, part) => n + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, part) => n + part.byteLength, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

async function inflate(data: Uint8Array, expected: number): Promise<Uint8Array> {
  if (expected > data.byteLength * MAX_RATIO) {
    throw new ZipError('A file in the archive is damaged');
  }
  if (typeof DecompressionStream === 'undefined') {
    try {
      return inflateRaw(data, expected);
    } catch {
      throw new ZipError('A file in the archive is damaged');
    }
  }
  const reader = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const out = new Uint8Array(expected);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new ZipError('A file in the archive is damaged');
    });
    if (done) break;
    // Stop at the size the archive declared rather than unpack whatever the data says.
    if (at + value.byteLength > expected) {
      await reader.cancel();
      throw new ZipError('A file in the archive is damaged');
    }
    out.set(value, at);
    at += value.byteLength;
  }
  if (at !== expected) throw new ZipError('A file in the archive is damaged');
  return out;
}

export type UnzipLimits = {
  maxEntries: number;
  maxBytes: number;
  /** How much the deflated files may unpack to together, where that is less than `maxBytes`. */
  maxInflated?: number;
};

/** Which files to unpack; the others are skipped without being read. */
export type UnzipPick = (name: string) => boolean;

/**
 * The files in a ZIP, by name. Folders are left out. Sizes come from the central directory and
 * are checked before anything is unpacked, so a small file can't unpack into a huge one.
 */
export async function unzip(
  bytes: Uint8Array,
  limits: UnzipLimits = { maxEntries: 2500, maxBytes: 200 * 1024 * 1024 },
  pick: UnzipPick = () => true,
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('This is not a ZIP file');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > limits.maxEntries) throw new ZipError('The archive holds too many files');
  const files = new Map<string, Uint8Array>();
  let total = 0;
  let inflated = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) {
      throw new ZipError('The archive is damaged');
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/') || !pick(name) || files.has(name)) continue;
    if (flags & 1) throw new ZipError('Encrypted archives are not supported');
    total += size;
    if (method === 8) inflated += size;
    if (total > limits.maxBytes || inflated > (limits.maxInflated ?? limits.maxBytes)) {
      throw new ZipError('The archive unpacks to too much data');
    }
    if (localAt + 30 > bytes.byteLength || view.getUint32(localAt, true) !== 0x04034b50) {
      throw new ZipError('The archive is damaged');
    }
    const start =
      localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    if (start + packed > bytes.byteLength) throw new ZipError('The archive is damaged');
    const raw = bytes.subarray(start, start + packed);
    let data: Uint8Array;
    if (method === 0) {
      if (packed !== size) throw new ZipError('The archive is damaged');
      data = raw;
    } else if (method === 8) {
      data = await inflate(raw, size);
    } else {
      throw new ZipError('The archive uses a compression Daymark can’t read');
    }
    if (crc32(data) !== crc) throw new ZipError(`${name} in the archive is damaged`);
    files.set(name, data);
  }
  return files;
}
