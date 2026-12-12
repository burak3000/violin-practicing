/**
 * Bytes -> text for sheet-music files, without `TextDecoder` (which React
 * Native's JS engine may not provide) and with no platform imports.
 *
 * Reads UTF-8 and UTF-16 (little- or big-endian, with a byte-order mark, or
 * without one when the first characters are an XML `<`). Malformed UTF-8 never
 * fails: each bad sequence becomes U+FFFD. A BOM is removed.
 *
 * `decodeXmlBytes` additionally honours the `encoding` in the XML declaration
 * only as far as it matters: UTF-8, ASCII and UTF-16 are accepted (a mismatch
 * between the declaration and the actual bytes is tolerated -- the bytes win);
 * any other declared encoding (ISO-8859-1, windows-1252, Shift_JIS ...) is
 * refused with a clear message instead of being misread as UTF-8.
 */

export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be';

const CHUNK = 8192;

function fromCodeUnits(units: number[]): string {
  return String.fromCharCode.apply(null, units);
}

/** Decodes UTF-8 bytes in `[start, end)`; invalid sequences become U+FFFD. */
export function decodeUtf8(bytes: Uint8Array, start = 0, end = bytes.length): string {
  const parts: string[] = [];
  let units: number[] = [];
  let i = start;
  while (i < end) {
    const b = bytes[i]!;
    let code: number;
    if (b < 0x80) {
      code = b;
      i += 1;
    } else if (b >= 0xc2 && b <= 0xdf && i + 1 < end && (bytes[i + 1]! & 0xc0) === 0x80) {
      code = ((b & 0x1f) << 6) | (bytes[i + 1]! & 0x3f);
      i += 2;
    } else if (
      b >= 0xe0 &&
      b <= 0xef &&
      i + 2 < end &&
      (bytes[i + 1]! & 0xc0) === 0x80 &&
      (bytes[i + 2]! & 0xc0) === 0x80
    ) {
      code = ((b & 0x0f) << 12) | ((bytes[i + 1]! & 0x3f) << 6) | (bytes[i + 2]! & 0x3f);
      if (code < 0x800 || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd;
      i += 3;
    } else if (
      b >= 0xf0 &&
      b <= 0xf4 &&
      i + 3 < end &&
      (bytes[i + 1]! & 0xc0) === 0x80 &&
      (bytes[i + 2]! & 0xc0) === 0x80 &&
      (bytes[i + 3]! & 0xc0) === 0x80
    ) {
      code =
        ((b & 0x07) << 18) |
        ((bytes[i + 1]! & 0x3f) << 12) |
        ((bytes[i + 2]! & 0x3f) << 6) |
        (bytes[i + 3]! & 0x3f);
      i += 4;
      if (code < 0x10000 || code > 0x10ffff) code = 0xfffd;
    } else {
      code = 0xfffd;
      i += 1;
    }
    if (code >= 0x10000) {
      code -= 0x10000;
      units.push(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
    } else {
      units.push(code);
    }
    if (units.length >= CHUNK) {
      parts.push(fromCodeUnits(units));
      units = [];
    }
  }
  if (units.length > 0) parts.push(fromCodeUnits(units));
  return parts.join('');
}

/** Decodes UTF-16 bytes in `[start, end)` (a trailing odd byte is ignored; lone surrogates are kept as they are). */
export function decodeUtf16(
  bytes: Uint8Array,
  start: number,
  end: number,
  littleEndian: boolean,
): string {
  const parts: string[] = [];
  let units: number[] = [];
  for (let i = start; i + 1 < end; i += 2) {
    units.push(littleEndian ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!);
    if (units.length >= CHUNK) {
      parts.push(fromCodeUnits(units));
      units = [];
    }
  }
  if (units.length > 0) parts.push(fromCodeUnits(units));
  return parts.join('');
}

/** Which encoding the bytes use, judged by a byte-order mark or, failing that, by a leading `<` in UTF-16; and where the text starts. */
export function sniffEncoding(bytes: Uint8Array): { encoding: TextEncodingName; offset: number } {
  const [a, b, c] = [bytes[0], bytes[1], bytes[2]];
  if (a === 0xef && b === 0xbb && c === 0xbf) return { encoding: 'utf-8', offset: 3 };
  if (a === 0xff && b === 0xfe) return { encoding: 'utf-16le', offset: 2 };
  if (a === 0xfe && b === 0xff) return { encoding: 'utf-16be', offset: 2 };
  if (a === 0x3c && b === 0x00) return { encoding: 'utf-16le', offset: 0 };
  if (a === 0x00 && b === 0x3c) return { encoding: 'utf-16be', offset: 0 };
  return { encoding: 'utf-8', offset: 0 };
}

export interface DecodedText {
  readonly text: string;
  readonly encoding: TextEncodingName;
}

/** Decodes a whole file as text (UTF-8 or UTF-16, by byte-order mark), removing the BOM. Never fails. */
export function decodeTextBytes(bytes: Uint8Array): DecodedText {
  const { encoding, offset } = sniffEncoding(bytes);
  const text =
    encoding === 'utf-8'
      ? decodeUtf8(bytes, offset)
      : decodeUtf16(bytes, offset, bytes.length, encoding === 'utf-16le');
  return { text, encoding };
}

const XML_DECLARATION_ENCODING = /^\s*<\?xml\s[^>]*?\bencoding\s*=\s*["']([^"']+)["']/i;
const ACCEPTED_DECLARED = /^(utf-?8|us-ascii|ascii|utf-?16(le|be)?|ucs-?2)$/i;

export type XmlDecodeResult =
  | { readonly ok: true; readonly text: string; readonly encoding: TextEncodingName }
  | { readonly ok: false; readonly error: string };

/** Decodes the bytes of an XML file, refusing a declared encoding other than UTF-8 / ASCII / UTF-16. */
export function decodeXmlBytes(bytes: Uint8Array): XmlDecodeResult {
  const decoded = decodeTextBytes(bytes);
  const declared = XML_DECLARATION_ENCODING.exec(decoded.text.slice(0, 300))?.[1];
  if (declared !== undefined && !ACCEPTED_DECLARED.test(declared.trim())) {
    return {
      ok: false,
      error: `The file declares the text encoding "${declared}"; only UTF-8 and UTF-16 are supported. Save it again as UTF-8.`,
    };
  }
  return { ok: true, ...decoded };
}
