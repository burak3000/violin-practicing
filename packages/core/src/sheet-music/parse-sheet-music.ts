/**
 * One entry point for every sheet-music file the app imports: ABC notation,
 * MusicXML (`.musicxml`, `.xml`) and compressed MusicXML (`.mxl`). The caller
 * hands over the file's name and raw bytes; the result is the same
 * `AbcParseResult` every format produces, so the apps need no per-format code.
 *
 * ## Detecting the format
 *
 * By **content first**; the file name is only a tie-breaker (a file is often
 * saved with the wrong extension, and a `.txt` may hold anything):
 *
 * 1. The ZIP signature (`PK\x03\x04`, or `PK\x05\x06` for an empty archive) -> compressed
 *    MusicXML (`.mxl`).
 * 2. After a byte-order mark and white space, a `<` -> MusicXML (the XML reader and the
 *    score check then report a file that is XML but not a score). UTF-16 is recognised too.
 * 3. NUL bytes in the first 4 KB (and not UTF-16) -> binary data: refused, not guessed at.
 * 4. Otherwise text -> ABC notation. The extension breaks this tie only for a file whose
 *    name says XML or `.mxl` but whose content is neither: that gets a message saying so,
 *    rather than an ABC "no tune found".
 *
 * Text is decoded as UTF-8 or UTF-16 (by byte-order mark). An XML file that declares
 * another encoding is refused with a message (see `musicxml/xml-text.ts`).
 *
 * The raw size is capped (`MAX_SHEET_MUSIC_BYTES`) before anything is decoded. Never
 * throws: every failure is a result with no tunes and warnings, and each failure's
 * warnings end with what the file was detected as. A successful read adds no warnings of
 * its own: for an ABC file the result is exactly `parseAbc(text)`.
 *
 * Pure TypeScript, zero platform imports.
 */

import { parseAbc, type AbcParseResult } from '../abc/abc-parser.js';
import { MAX_MXL_BYTES, readMxl } from '../musicxml/mxl-reader.js';
import { parseMusicXml } from '../musicxml/musicxml-parser.js';
import {
  decodeTextBytes,
  decodeUtf16,
  decodeUtf8,
  decodeXmlBytes,
  sniffEncoding,
} from '../musicxml/xml-text.js';

/** Largest file accepted, in bytes (the compressed-MusicXML limit; a text file is far smaller). */
export const MAX_SHEET_MUSIC_BYTES = MAX_MXL_BYTES;

export interface SheetMusicInput {
  /** The file name (or path); used to name the file in messages and as a tie-breaker. */
  readonly name: string;
  readonly bytes: Uint8Array;
}

export type SheetMusicFormat = 'abc' | 'musicxml' | 'mxl' | 'binary' | 'empty';

export interface SheetMusicDetection {
  readonly format: SheetMusicFormat;
  /** Why, for messages: "ZIP signature", "starts with XML", "text", ... */
  readonly reason: string;
}

const FORMAT_LABEL: Readonly<Record<SheetMusicFormat, string>> = {
  abc: 'ABC notation',
  musicxml: 'MusicXML',
  mxl: 'compressed MusicXML (.mxl)',
  binary: 'binary data',
  empty: 'an empty file',
};

const XML_EXTENSION = /\.(xml|musicxml)$/i;
const MXL_EXTENSION = /\.mxl$/i;
const SNIFF_BYTES = 4096;

function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/** The first characters of a text file (BOM removed, UTF-16 recognised), for deciding what it is. */
function textPrefix(bytes: Uint8Array): string {
  const { encoding, offset } = sniffEncoding(bytes);
  const end = Math.min(bytes.length, offset + SNIFF_BYTES);
  return encoding === 'utf-8'
    ? decodeUtf8(bytes, offset, end)
    : decodeUtf16(bytes, offset, end, encoding === 'utf-16le');
}

/** Decides what a file is, by its content first and its name second. Exported so a UI can show it; `parseSheetMusic` uses it. */
export function detectSheetMusicFormat(name: string, bytes: Uint8Array): SheetMusicDetection {
  if (bytes.length === 0) return { format: 'empty', reason: 'no content' };
  if (isZip(bytes)) return { format: 'mxl', reason: 'a ZIP archive signature' };

  const { encoding } = sniffEncoding(bytes);
  const prefix = textPrefix(bytes).trimStart();
  if (prefix.startsWith('<')) return { format: 'musicxml', reason: 'content that starts as XML' };

  if (encoding === 'utf-8') {
    const head = Math.min(bytes.length, SNIFF_BYTES);
    for (let i = 0; i < head; i += 1) {
      if (bytes[i] === 0) return { format: 'binary', reason: 'binary content' };
    }
  }
  if (MXL_EXTENSION.test(name)) return { format: 'mxl', reason: 'its .mxl file name only' };
  if (XML_EXTENSION.test(name)) return { format: 'musicxml', reason: 'its XML file name only' };
  return { format: 'abc', reason: 'text content' };
}

function fail(detection: SheetMusicDetection, ...messages: readonly string[]): AbcParseResult {
  return {
    tunes: [],
    warnings: [
      ...messages,
      `The file was read as ${FORMAT_LABEL[detection.format]} (judged from ${detection.reason}).`,
    ],
  };
}

function withDetection(result: AbcParseResult, detection: SheetMusicDetection): AbcParseResult {
  return result.tunes.length > 0 ? result : fail(detection, ...result.warnings);
}

/**
 * Reads a sheet-music file of any supported format into the shared parse result.
 * Never throws; see the module comment.
 */
export function parseSheetMusic(input: SheetMusicInput): AbcParseResult {
  try {
    return parseSheetMusicUnchecked(input);
  } catch {
    return { tunes: [], warnings: ['This file could not be read.'] };
  }
}

function parseSheetMusicUnchecked(input: SheetMusicInput): AbcParseResult {
  const { name, bytes } = input;
  if (bytes.length > MAX_SHEET_MUSIC_BYTES) {
    return {
      tunes: [],
      warnings: [
        `This file is too large to be sheet music (over ${MAX_SHEET_MUSIC_BYTES.toLocaleString('en-US')} bytes).`,
      ],
    };
  }

  const detection = detectSheetMusicFormat(name, bytes);
  switch (detection.format) {
    case 'empty':
      return fail(detection, 'The file is empty.');
    case 'binary':
      return fail(
        detection,
        'The file contains binary data, not sheet music. Choose an ABC (.abc, .txt), MusicXML (.musicxml, .xml) or compressed MusicXML (.mxl) file.',
      );
    case 'mxl': {
      if (!isZip(bytes)) {
        return fail(detection, `"${name}" has the .mxl extension but is not a ZIP archive.`);
      }
      const archive = readMxl(bytes);
      if (!archive.ok)
        return fail(detection, `The compressed MusicXML file cannot be read: ${archive.error}`);
      const result = parseMusicXml(archive.text);
      if (result.tunes.length === 0) return withDetection(result, detection);
      return archive.notes.length > 0
        ? { ...result, warnings: [...archive.notes, ...result.warnings] }
        : result;
    }
    case 'musicxml': {
      if (!prefixLooksLikeXml(bytes)) {
        return fail(detection, `"${name}" has an XML extension but does not contain XML.`);
      }
      const decoded = decodeXmlBytes(bytes);
      if (!decoded.ok) return fail(detection, decoded.error);
      return withDetection(parseMusicXml(decoded.text), detection);
    }
    case 'abc':
      return withDetection(parseAbc(decodeTextBytes(bytes).text), detection);
  }
}

function prefixLooksLikeXml(bytes: Uint8Array): boolean {
  return textPrefix(bytes).trimStart().startsWith('<');
}
