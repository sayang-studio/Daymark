// Unpacks deflated data (RFC 1951) in plain TypeScript, for the one place Daymark runs without
// `DecompressionStream`: Hermes, in the Android app. Everywhere else the platform does it, faster.

/** The data isn't deflate, was cut short, or doesn't unpack to the size it was said to. */
export class InflateError extends Error {}

/**
 * Deflate packs at most 258 bytes into two bits, so nothing unpacks to more than 1032 times its
 * size; a file that claims more lies, and no room need be made for it.
 */
export const MAX_RATIO = 1032;

/** Lengths and distances: the base of each code, and how many extra bits follow it. */
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
/** The order a block lists the lengths of its length codes in. */
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/**
 * A Huffman code as a table: the next `bits` bits, as they come, give `symbol << 4 | length`. Zero
 * is a code nobody uses.
 */
type Codes = { bits: number; table: Uint16Array };

function codesOf(lengths: Uint8Array): Codes {
  const count = new Uint16Array(16);
  let bits = 0;
  for (const length of lengths) {
    if (length === 0) continue;
    count[length] = (count[length] ?? 0) + 1;
    if (length > bits) bits = length;
  }
  const next = new Uint16Array(16);
  let code = 0;
  for (let length = 1; length <= bits; length++) {
    code = (code + (count[length - 1] ?? 0)) << 1;
    next[length] = code;
    // More codes than there are of this length.
    if (code + (count[length] ?? 0) > 1 << length) throw new InflateError();
  }
  const table = new Uint16Array(1 << bits);
  lengths.forEach((length, symbol) => {
    if (length === 0) return;
    let value = next[length] ?? 0;
    next[length] = value + 1;
    // Codes come highest bit first, everything else lowest first: turned around once, here.
    let turned = 0;
    for (let i = 0; i < length; i++) {
      turned = (turned << 1) | (value & 1);
      value >>= 1;
    }
    for (let at = turned; at < table.length; at += 1 << length) {
      table[at] = (symbol << 4) | length;
    }
  });
  return { bits, table };
}

let fixed: { literals: Codes; distances: Codes } | null = null;
/** The codes every block of the fixed kind uses. */
function fixedCodes() {
  if (!fixed) {
    const lengths = new Uint8Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280);
    lengths.fill(8, 280);
    fixed = { literals: codesOf(lengths), distances: codesOf(new Uint8Array(30).fill(5)) };
  }
  return fixed;
}

/** Unpacks `data` to exactly `size` bytes, never more; throws an `InflateError` otherwise. */
export function inflateRaw(data: Uint8Array, size: number): Uint8Array {
  if (size > data.byteLength * MAX_RATIO) throw new InflateError();
  const out = new Uint8Array(size);
  const end = data.byteLength * 8;
  /** Where in `data` reading is, in bits, and in `out` writing is, in bytes. */
  let at = 0;
  let written = 0;

  /** The next bits, at least 17 of them, without moving on; zeros past the end. */
  const peek = () => {
    const byte = at >> 3;
    return (
      ((data[byte] ?? 0) | ((data[byte + 1] ?? 0) << 8) | ((data[byte + 2] ?? 0) << 16)) >> (at & 7)
    );
  };
  const skip = (bits: number) => {
    at += bits;
    if (at > end) throw new InflateError();
  };
  const take = (bits: number) => {
    const value = peek() & ((1 << bits) - 1);
    skip(bits);
    return value;
  };
  const symbol = ({ bits, table }: Codes) => {
    const entry = table[peek() & ((1 << bits) - 1)] ?? 0;
    if (entry === 0) throw new InflateError();
    skip(entry & 15);
    return entry >> 4;
  };

  /** The codes a block brings along, themselves packed with a code of their own. */
  const ownCodes = () => {
    const literals = take(5) + 257;
    const distances = take(5) + 1;
    const listed = take(4) + 4;
    const orders = new Uint8Array(19);
    for (let i = 0; i < listed; i++) orders[CODE_ORDER[i] ?? 0] = take(3);
    const codes = codesOf(orders);
    const lengths = new Uint8Array(literals + distances);
    for (let i = 0; i < lengths.length;) {
      const next = symbol(codes);
      if (next < 16) {
        lengths[i++] = next;
        continue;
      }
      // The one before again, or a run of codes nobody uses.
      if (next === 16 && i === 0) throw new InflateError();
      const value = next === 16 ? (lengths[i - 1] ?? 0) : 0;
      const times = next === 16 ? 3 + take(2) : next === 17 ? 3 + take(3) : 11 + take(7);
      if (i + times > lengths.length) throw new InflateError();
      lengths.fill(value, i, i + times);
      i += times;
    }
    return {
      literals: codesOf(lengths.subarray(0, literals)),
      distances: codesOf(lengths.subarray(literals)),
    };
  };

  const block = ({ literals, distances }: { literals: Codes; distances: Codes }) => {
    for (;;) {
      const next = symbol(literals);
      if (next === 256) return;
      if (next < 256) {
        if (written >= size) throw new InflateError();
        out[written++] = next;
        continue;
      }
      const long = next - 257;
      const base = LENGTH_BASE[long];
      if (base === undefined) throw new InflateError();
      const length = base + take(LENGTH_EXTRA[long] ?? 0);
      const far = symbol(distances);
      const back = DISTANCE_BASE[far];
      if (back === undefined) throw new InflateError();
      const distance = back + take(DISTANCE_EXTRA[far] ?? 0);
      if (distance > written || written + length > size) throw new InflateError();
      // Byte by byte: a match may reach into what it is itself writing.
      for (let i = 0; i < length; i++, written++) out[written] = out[written - distance] ?? 0;
    }
  };

  for (let last = false; !last;) {
    last = take(1) === 1;
    const kind = take(2);
    if (kind === 0) {
      at = (at + 7) & ~7;
      const length = take(16);
      const check = take(16);
      const from = at >> 3;
      if ((length ^ check) !== 0xffff || written + length > size) throw new InflateError();
      skip(length * 8);
      out.set(data.subarray(from, from + length), written);
      written += length;
    } else if (kind === 1) block(fixedCodes());
    else if (kind === 2) block(ownCodes());
    else throw new InflateError();
  }
  if (written !== size) throw new InflateError();
  return out;
}
