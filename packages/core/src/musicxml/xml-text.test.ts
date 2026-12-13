import { describe, expect, it } from 'vitest';
import {
  decodeTextBytes,
  decodeUtf16,
  decodeUtf8,
  decodeXmlBytes,
  sniffEncoding,
} from './xml-text.js';

const utf8 = (text: string) => new TextEncoder().encode(text);
function utf16(text: string, littleEndian: boolean, bom = true): Uint8Array {
  const out: number[] = bom ? (littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]) : [];
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    out.push(...(littleEndian ? [unit & 0xff, unit >> 8] : [unit >> 8, unit & 0xff]));
  }
  return Uint8Array.from(out);
}

describe('decodeUtf8', () => {
  it('matches TextDecoder on valid text of every width, including emoji and long input', () => {
    for (const text of [
      '',
      'abc',
      'café ü',
      '€ ☃',
      'violin \u{1F3BB} \u{10FFFF}',
      'x'.repeat(50_000) + 'é',
    ]) {
      expect(decodeUtf8(utf8(text))).toBe(text);
    }
  });

  it('turns malformed sequences into U+FFFD, like TextDecoder, without failing', () => {
    const cases: number[][] = [
      [0x61, 0x80, 0x62], // stray continuation
      [0xc0, 0xaf], // overlong
      [0xe2, 0x82], // truncated
      [0xed, 0xa0, 0x80], // a surrogate
      [0xf5, 0x80, 0x80, 0x80], // above U+10FFFF
      [0xff, 0xfe],
    ];
    for (const bytes of cases) {
      const ours = decodeUtf8(Uint8Array.from(bytes));
      expect(ours).toContain('�');
      expect(ours.length).toBeGreaterThan(0);
    }
    expect(decodeUtf8(Uint8Array.from([0x61, 0x80, 0x62]))).toBe('a�b');
  });

  it('decodes a sub-range', () => {
    expect(decodeUtf8(utf8('abcdef'), 2, 4)).toBe('cd');
  });
});

describe('decodeUtf16 and sniffing', () => {
  it('decodes both byte orders, including surrogate pairs', () => {
    const text = 'Violin é \u{1F3BB}';
    expect(decodeUtf16(utf16(text, true, false), 0, 2 * text.length, true)).toBe(text);
    expect(decodeUtf16(utf16(text, false, false), 0, 2 * text.length, false)).toBe(text);
  });

  it('ignores an odd trailing byte', () => {
    expect(decodeUtf16(Uint8Array.from([0x41, 0x00, 0x42]), 0, 3, true)).toBe('A');
  });

  it('recognises BOMs, and UTF-16 XML without a BOM', () => {
    expect(sniffEncoding(Uint8Array.from([0xef, 0xbb, 0xbf, 0x3c]))).toEqual({
      encoding: 'utf-8',
      offset: 3,
    });
    expect(sniffEncoding(Uint8Array.from([0xff, 0xfe, 0x3c, 0]))).toEqual({
      encoding: 'utf-16le',
      offset: 2,
    });
    expect(sniffEncoding(Uint8Array.from([0xfe, 0xff, 0, 0x3c]))).toEqual({
      encoding: 'utf-16be',
      offset: 2,
    });
    expect(sniffEncoding(Uint8Array.from([0x3c, 0, 0x3f, 0]))).toEqual({
      encoding: 'utf-16le',
      offset: 0,
    });
    expect(sniffEncoding(Uint8Array.from([0, 0x3c, 0, 0x3f]))).toEqual({
      encoding: 'utf-16be',
      offset: 0,
    });
    expect(sniffEncoding(utf8('X:1'))).toEqual({ encoding: 'utf-8', offset: 0 });
    expect(sniffEncoding(new Uint8Array(0))).toEqual({ encoding: 'utf-8', offset: 0 });
  });

  it('removes the BOM when decoding a whole file', () => {
    expect(decodeTextBytes(Uint8Array.from([0xef, 0xbb, 0xbf, 0x41])).text).toBe('A');
    expect(decodeTextBytes(utf16('<a/>', true)).text).toBe('<a/>');
    expect(decodeTextBytes(utf16('<a/>', false)).encoding).toBe('utf-16be');
  });
});

describe('decodeXmlBytes: declared encodings', () => {
  const doc = (encoding: string) => `<?xml version="1.0" encoding="${encoding}"?><a>é</a>`;

  it('accepts UTF-8, ASCII and UTF-16 declarations (any case, either quote)', () => {
    for (const declared of ['UTF-8', 'utf-8', 'utf8', 'US-ASCII', 'UTF-16', 'utf-16le']) {
      const result = decodeXmlBytes(utf8(doc(declared)));
      expect(result.ok, declared).toBe(true);
    }
    expect(decodeXmlBytes(utf8("<?xml version='1.0' encoding='UTF-8'?><a/>")).ok).toBe(true);
  });

  it('accepts a file with no declaration', () => {
    const result = decodeXmlBytes(utf8('<a>x</a>'));
    expect(result).toMatchObject({ ok: true, text: '<a>x</a>' });
  });

  it('refuses any other declared encoding with a message that names it', () => {
    for (const declared of ['ISO-8859-1', 'windows-1252', 'Shift_JIS', 'UTF-32', 'EUC-KR']) {
      const result = decodeXmlBytes(utf8(doc(declared)));
      expect(result.ok, declared).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain(declared);
        expect(result.error).toMatch(/only UTF-8 and UTF-16/);
      }
    }
  });

  it('reads UTF-16 files, declared as UTF-16 or UTF-8, and refuses a UTF-16 file that declares Latin-1', () => {
    const ok = decodeXmlBytes(utf16(doc('UTF-16'), true));
    expect(ok).toMatchObject({ ok: true, encoding: 'utf-16le' });
    if (ok.ok) expect(ok.text).toContain('é');
    expect(decodeXmlBytes(utf16(doc('UTF-8'), false)).ok).toBe(true);
    expect(decodeXmlBytes(utf16(doc('ISO-8859-1'), true)).ok).toBe(false);
  });

  it('does not mistake an "encoding" word later in the file for the declaration', () => {
    const result = decodeXmlBytes(utf8('<?xml version="1.0"?><a note=\'encoding="latin1"\'/>'));
    expect(result.ok).toBe(true);
  });
});
