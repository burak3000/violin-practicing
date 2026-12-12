import { constants, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { InflateError, InflateTooLargeError, inflateRaw } from './inflate.js';

/** Deterministic pseudo-random bytes (xorshift), so a failure can be reproduced. */
function randomBytes(length: number, seed = 1, alphabet = 256): Uint8Array {
  let state = seed >>> 0 || 1;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = state % alphabet;
  }
  return out;
}

function textBytes(length: number): Uint8Array {
  const words = [
    '<note>',
    '<pitch>',
    '<step>C</step>',
    '<octave>4</octave>',
    '</pitch>',
    '<duration>4</duration>',
    '</note>\n',
  ];
  const bytes = randomBytes(length, 7, words.length);
  const parts: string[] = [];
  let size = 0;
  for (let i = 0; size < length; i += 1) {
    const word = words[bytes[i % bytes.length]! % words.length]!;
    parts.push(word);
    size += word.length;
  }
  return new TextEncoder().encode(parts.join('')).subarray(0, length);
}

function inflate(compressed: Uint8Array, cap = 1 << 28): Uint8Array {
  return inflateRaw(compressed, 0, compressed.length, cap, 0);
}

describe('inflateRaw: agrees with zlib', () => {
  const inputs: Array<[string, Uint8Array]> = [
    ['empty', new Uint8Array(0)],
    ['one byte', Uint8Array.of(42)],
    ['short text', new TextEncoder().encode('hello hello hello hello world')],
    ['xml-like text', textBytes(60_000)],
    ['random bytes (incompressible)', randomBytes(70_000, 3)],
    ['low-entropy bytes', randomBytes(80_000, 5, 4)],
    ['zeros', new Uint8Array(500_000)],
    [
      'long repeats of a short pattern',
      Uint8Array.from({ length: 200_000 }, (_, i) => (i % 7) + 65),
    ],
  ];
  const options: Array<[string, Parameters<typeof deflateRawSync>[1]]> = [
    ['level 0 (stored)', { level: 0 }],
    ['level 1', { level: 1 }],
    ['level 6', { level: 6 }],
    ['level 9', { level: 9 }],
    ['fixed Huffman', { strategy: constants.Z_FIXED }],
    ['Huffman only', { strategy: constants.Z_HUFFMAN_ONLY }],
    ['RLE', { strategy: constants.Z_RLE }],
    ['small window', { windowBits: 9, level: 6 }],
  ];
  for (const [inputName, input] of inputs) {
    for (const [optionName, option] of options) {
      it(`${inputName}, ${optionName}`, () => {
        const result = inflate(deflateRawSync(input, option));
        expect(result.length).toBe(input.length);
        expect(Buffer.compare(result, input)).toBe(0);
      });
    }
  }

  it('reads the range it is given, not the whole array', () => {
    const payload = deflateRawSync(new TextEncoder().encode('inside'));
    const padded = new Uint8Array(payload.length + 10);
    padded.fill(0xff);
    padded.set(payload, 5);
    expect(new TextDecoder().decode(inflateRaw(padded, 5, 5 + payload.length, 100))).toBe('inside');
  });

  it('inflates several megabytes in a reasonable time', () => {
    const input = textBytes(6_000_000);
    const compressed = deflateRawSync(input);
    const started = Date.now();
    const result = inflate(compressed);
    expect(Date.now() - started).toBeLessThan(8000);
    expect(Buffer.compare(result, input)).toBe(0);
  });
});

describe('inflateRaw: the output limit is enforced while inflating', () => {
  it('stops a bomb at the limit, long before the data would have ended', () => {
    const bomb = deflateRawSync(new Uint8Array(100_000_000), { level: 9 });
    expect(bomb.length).toBeLessThan(200_000);
    const started = Date.now();
    expect(() => inflateRaw(bomb, 0, bomb.length, 1_000_000, 0)).toThrow(InflateTooLargeError);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('accepts output of exactly the limit and refuses one byte more', () => {
    const input = textBytes(5000);
    const compressed = deflateRawSync(input);
    expect(inflateRaw(compressed, 0, compressed.length, 5000, 0).length).toBe(5000);
    expect(() => inflateRaw(compressed, 0, compressed.length, 4999, 0)).toThrow(
      InflateTooLargeError,
    );
  });

  it('refuses a stored block longer than the limit', () => {
    const compressed = deflateRawSync(randomBytes(3000, 9), { level: 0 });
    expect(() => inflateRaw(compressed, 0, compressed.length, 2000, 0)).toThrow(
      InflateTooLargeError,
    );
  });

  it('does not allocate what a forged size hint claims', () => {
    const compressed = deflateRawSync(new TextEncoder().encode('tiny'));
    expect(inflateRaw(compressed, 0, compressed.length, 2 ** 31, 2 ** 31).length).toBe(4);
  });
});

describe('inflateRaw: corrupt and truncated data', () => {
  it('rejects every truncation of a stream', () => {
    for (const option of [{ level: 6 }, { level: 0 }, { strategy: constants.Z_FIXED }]) {
      const compressed = deflateRawSync(textBytes(3000), option);
      for (let cut = 0; cut < compressed.length; cut += 1) {
        expect(() => inflateRaw(compressed, 0, cut, 1 << 20, 0)).toThrow(InflateError);
      }
    }
  });

  it('rejects hand-made invalid streams', () => {
    const bad: Array<[string, number[]]> = [
      ['block type 3', [0b00000111]],
      ['stored block with a wrong complement', [0b00000001, 5, 0, 0, 0, 1, 2, 3, 4, 5]],
      ['stored block cut short', [0b00000001, 5, 0, 0xfa, 0xff, 1, 2]],
      // Fixed-Huffman block whose first symbol is a length code (a match with nothing before it).
      ['match before the start', [0b00000011, 0b00000010, 0, 0]],
      ['nothing at all', []],
    ];
    for (const [name, bytes] of bad) {
      expect(() => inflate(Uint8Array.from(bytes)), name).toThrow(InflateError);
    }
  });

  it('explains an incomplete code-length code (a dynamic block whose header is inconsistent)', () => {
    // BFINAL=1, BTYPE=2, HLIT=0, HDIST=0, HCLEN=0 (four code-length codes: 16, 17, 18, 0),
    // then lengths 1, 0, 0, 0: a single 1-bit code, which leaves half of the code space unused.
    const bits: number[] = [1, 0, 1, ...new Array<number>(14).fill(0)];
    for (const length of [1, 0, 0, 0]) bits.push(length & 1, (length >> 1) & 1, (length >> 2) & 1);
    const bytes = new Uint8Array(Math.ceil(bits.length / 8) + 2);
    bits.forEach((bit, i) => (bytes[i >> 3]! |= bit << (i & 7)));
    expect(() => inflate(bytes)).toThrow(/Incomplete code-length code/);
  });

  it('never fails with anything but InflateError, and never exceeds the limit, on mutated streams', () => {
    const base = deflateRawSync(textBytes(20_000), { level: 6 });
    const noise = randomBytes(2000, 11);
    for (let n = 0; n < 1000; n += 1) {
      const copy = Uint8Array.from(base);
      const flips = 1 + (noise[n % 2000]! % 4);
      for (let f = 0; f < flips; f += 1) {
        const at = (noise[(n * 7 + f * 13) % 2000]! * 257 + noise[(n + f) % 2000]!) % copy.length;
        copy[at] = noise[(n * 3 + f) % 2000]!;
      }
      try {
        const out = inflateRaw(copy, 0, copy.length, 50_000, 0);
        expect(out.length).toBeLessThanOrEqual(50_000);
      } catch (error) {
        expect(error).toBeInstanceOf(InflateError);
      }
    }
  });

  it('survives random bytes as a "stream"', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const junk = randomBytes(200, seed);
      try {
        inflateRaw(junk, 0, junk.length, 10_000, 0);
      } catch (error) {
        expect(error).toBeInstanceOf(InflateError);
      }
    }
  });
});
