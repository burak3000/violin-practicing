/**
 * A small DEFLATE (RFC 1951) decompressor, written for reading `.mxl` files.
 *
 * ## Why not a library
 *
 * `.mxl` is a ZIP whose entries are DEFLATE-compressed. The usual pure-JS
 * choice, `fflate`, would add a dependency to `packages/core` that has to bundle
 * under Metro (React Native), Vite (the Electron renderer) and Vitest alike, and
 * its safe use needs its streaming API anyway to stop a decompression bomb
 * *while* inflating. A DEFLATE decoder is ~200 lines (this file follows the
 * structure of zlib's `puff.c` reference decoder), has no platform imports at all,
 * and the output limit is a first-class part of it. It is tested against Node's
 * zlib (`inflate.test.ts`) over random, repetitive, stored, fixed- and
 * dynamic-Huffman data and over deliberately corrupted streams.
 *
 * ## Safety
 *
 * - **`maxOutput` is enforced while inflating**: the output buffer never grows
 *   past it, and the call fails the moment a block would write one byte more.
 * - Every read is bounds-checked; truncated or corrupt input throws
 *   `InflateError`, never loops (each iteration consumes input or ends).
 * - The output buffer starts small (not at any size the input *claims*) and
 *   doubles, so a forged header cannot make it allocate a lot up front.
 *
 * Speed is that of a straightforward bit-at-a-time canonical-Huffman decoder:
 * a few MB of output per second -- plenty for a MusicXML file.
 *
 * Pure TypeScript, zero platform imports.
 */

export class InflateError extends Error {}

/** The inflated data would exceed the caller's limit. */
export class InflateTooLargeError extends InflateError {}

const MAX_BITS = 15;
const MAX_LENGTH_CODES = 286;
const MAX_DISTANCE_CODES = 30;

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
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman code: how many codes have each length, and the symbols in code order. */
interface Huffman {
  readonly count: Uint16Array;
  readonly symbol: Uint16Array;
}

/** Builds a decoding table from code lengths. `incomplete` is true when the code leaves unused bit patterns. */
function buildHuffman(
  lengths: ArrayLike<number>,
  n: number,
): { table: Huffman; incomplete: boolean } {
  const count = new Uint16Array(MAX_BITS + 1);
  for (let symbol = 0; symbol < n; symbol += 1) count[lengths[symbol]!]! += 1;
  let left = 1;
  for (let len = 1; len <= MAX_BITS; len += 1) {
    left <<= 1;
    left -= count[len]!;
    if (left < 0) throw new InflateError('Over-subscribed Huffman code.');
  }
  const offsets = new Uint16Array(MAX_BITS + 2);
  for (let len = 1; len <= MAX_BITS; len += 1) offsets[len + 1] = offsets[len]! + count[len]!;
  const symbol = new Uint16Array(n);
  for (let s = 0; s < n; s += 1) {
    const len = lengths[s]!;
    if (len !== 0) {
      symbol[offsets[len]!] = s;
      offsets[len]! += 1;
    }
  }
  return { table: { count, symbol }, incomplete: left > 0 };
}

let fixedTables: { literal: Huffman; distance: Huffman } | undefined;
function fixedHuffman(): { literal: Huffman; distance: Huffman } {
  if (!fixedTables) {
    const lengths = new Uint8Array(288);
    lengths.fill(8, 0, 144);
    lengths.fill(9, 144, 256);
    lengths.fill(7, 256, 280);
    lengths.fill(8, 280, 288);
    const distances = new Uint8Array(MAX_DISTANCE_CODES).fill(5);
    fixedTables = {
      literal: buildHuffman(lengths, 288).table,
      distance: buildHuffman(distances, MAX_DISTANCE_CODES).table,
    };
  }
  return fixedTables;
}

class Inflater {
  private pos: number;
  private bitBuffer = 0;
  private bitCount = 0;
  out: Uint8Array;
  outPos = 0;

  constructor(
    private readonly data: Uint8Array,
    start: number,
    private readonly end: number,
    private readonly maxOutput: number,
    initialSize: number,
  ) {
    this.pos = start;
    this.out = new Uint8Array(Math.max(16, Math.min(initialSize, maxOutput)));
  }

  private bits(n: number): number {
    while (this.bitCount < n) {
      if (this.pos >= this.end) throw new InflateError('The compressed data ends too early.');
      this.bitBuffer |= this.data[this.pos]! << this.bitCount;
      this.pos += 1;
      this.bitCount += 8;
    }
    const value = this.bitBuffer & ((1 << n) - 1);
    this.bitBuffer >>>= n;
    this.bitCount -= n;
    return value;
  }

  private decode(table: Huffman): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= MAX_BITS; len += 1) {
      code |= this.bits(1);
      const count = table.count[len]!;
      if (code - count < first) return table.symbol[index + (code - first)]!;
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new InflateError('Invalid Huffman code in the compressed data.');
  }

  /** Makes room for `extra` more output bytes, or fails if that would pass the limit. */
  private reserve(extra: number): void {
    const needed = this.outPos + extra;
    if (needed > this.maxOutput) {
      throw new InflateTooLargeError(`The data expands past ${this.maxOutput} bytes.`);
    }
    if (needed <= this.out.length) return;
    const grown = new Uint8Array(Math.min(this.maxOutput, Math.max(needed, this.out.length * 2)));
    grown.set(this.out.subarray(0, this.outPos));
    this.out = grown;
  }

  run(): void {
    let last = false;
    while (!last) {
      last = this.bits(1) === 1;
      const type = this.bits(2);
      if (type === 0) this.stored();
      else if (type === 1) {
        const fixed = fixedHuffman();
        this.codes(fixed.literal, fixed.distance);
      } else if (type === 2) this.dynamic();
      else throw new InflateError('Invalid block type in the compressed data.');
    }
  }

  private stored(): void {
    this.bitBuffer = 0;
    this.bitCount = 0;
    if (this.pos + 4 > this.end) throw new InflateError('The compressed data ends too early.');
    const length = this.data[this.pos]! | (this.data[this.pos + 1]! << 8);
    const inverse = this.data[this.pos + 2]! | (this.data[this.pos + 3]! << 8);
    if (length !== (~inverse & 0xffff)) throw new InflateError('Corrupt stored block.');
    this.pos += 4;
    if (this.pos + length > this.end) throw new InflateError('The compressed data ends too early.');
    this.reserve(length);
    this.out.set(this.data.subarray(this.pos, this.pos + length), this.outPos);
    this.outPos += length;
    this.pos += length;
  }

  private dynamic(): void {
    const nlen = this.bits(5) + 257;
    const ndist = this.bits(5) + 1;
    const ncode = this.bits(4) + 4;
    if (nlen > MAX_LENGTH_CODES || ndist > MAX_DISTANCE_CODES) {
      throw new InflateError('Too many length or distance codes.');
    }
    const lengths = new Uint8Array(MAX_LENGTH_CODES + MAX_DISTANCE_CODES);
    for (let i = 0; i < ncode; i += 1) lengths[CODE_LENGTH_ORDER[i]!] = this.bits(3);
    const codeLengths = buildHuffman(lengths.subarray(0, 19), 19);
    if (codeLengths.incomplete) throw new InflateError('Incomplete code-length code.');
    lengths.fill(0);
    let index = 0;
    while (index < nlen + ndist) {
      const symbol = this.decode(codeLengths.table);
      if (symbol < 16) {
        lengths[index] = symbol;
        index += 1;
        continue;
      }
      let value = 0;
      let repeat: number;
      if (symbol === 16) {
        if (index === 0) throw new InflateError('Repeat with no previous length.');
        value = lengths[index - 1]!;
        repeat = 3 + this.bits(2);
      } else if (symbol === 17) {
        repeat = 3 + this.bits(3);
      } else {
        repeat = 11 + this.bits(7);
      }
      if (index + repeat > nlen + ndist) throw new InflateError('Too many code lengths.');
      lengths.fill(value, index, index + repeat);
      index += repeat;
    }
    if (lengths[256] === 0) throw new InflateError('No end-of-block code.');
    const literal = buildHuffman(lengths.subarray(0, nlen), nlen);
    if (literal.incomplete && nlen - literal.table.count[0]! !== 1) {
      throw new InflateError('Incomplete literal/length code.');
    }
    const distance = buildHuffman(lengths.subarray(nlen, nlen + ndist), ndist);
    if (distance.incomplete && ndist - distance.table.count[0]! !== 1) {
      throw new InflateError('Incomplete distance code.');
    }
    this.codes(literal.table, distance.table);
  }

  private codes(literal: Huffman, distance: Huffman): void {
    for (;;) {
      const symbol = this.decode(literal);
      if (symbol < 256) {
        this.reserve(1);
        this.out[this.outPos] = symbol;
        this.outPos += 1;
      } else if (symbol === 256) {
        return;
      } else {
        const lengthIndex = symbol - 257;
        if (lengthIndex >= 29) throw new InflateError('Invalid length code.');
        const length = LENGTH_BASE[lengthIndex]! + this.bits(LENGTH_EXTRA[lengthIndex]!);
        const distanceSymbol = this.decode(distance);
        if (distanceSymbol >= MAX_DISTANCE_CODES) throw new InflateError('Invalid distance code.');
        const back = DISTANCE_BASE[distanceSymbol]! + this.bits(DISTANCE_EXTRA[distanceSymbol]!);
        if (back > this.outPos)
          throw new InflateError('A match reaches before the start of the data.');
        this.reserve(length);
        const out = this.out;
        let from = this.outPos - back;
        let to = this.outPos;
        for (let n = 0; n < length; n += 1) out[to++] = out[from++]!;
        this.outPos = to;
      }
    }
  }
}

/**
 * Inflates the raw DEFLATE stream in `data[start, end)`. Throws `InflateTooLargeError` as soon as the
 * output would pass `maxOutput` bytes, and `InflateError` for corrupt or truncated data.
 * `sizeHint` (the size the archive claims) only chooses the first buffer size, and is capped.
 */
export function inflateRaw(
  data: Uint8Array,
  start: number,
  end: number,
  maxOutput: number,
  sizeHint = 0,
): Uint8Array {
  const inflater = new Inflater(data, start, end, maxOutput, Math.min(sizeHint, 1 << 20));
  inflater.run();
  return inflater.out.subarray(0, inflater.outPos);
}
