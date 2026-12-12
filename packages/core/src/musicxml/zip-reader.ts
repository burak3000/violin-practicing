/**
 * A minimal, defensive ZIP reader (central directory, stored and DEFLATE
 * entries), written for `.mxl` files. It works on a `Uint8Array` and never
 * touches a file system, so entry names are only ever compared as strings --
 * there is no path to traverse.
 *
 * ## Limits (all enforced before or while work is done, never after)
 *
 * - archive size (`maxArchiveBytes`) and entry count (`maxEntries`) are checked
 *   before the directory is read;
 * - an entry is inflated with a hard output cap that is enforced *while
 *   inflating* (`inflate.ts`), so a "zip bomb" stops at the cap instead of
 *   filling memory. The cap is the smaller of the caller's `maxBytes` and the
 *   size the directory claims, and the result must match that claim exactly;
 * - the CRC-32 of every extracted entry is verified, so a corrupt archive is
 *   reported as corrupt rather than read as garbage;
 * - only the entries the caller asks for are inflated.
 *
 * Not supported, each with its own message: encrypted entries, compression
 * methods other than stored and DEFLATE, ZIP64, multi-disk archives.
 *
 * Pure TypeScript, zero platform imports.
 */

import { InflateError, InflateTooLargeError, inflateRaw } from './inflate.js';
import { decodeUtf8 } from './xml-text.js';

/** A problem with the archive, with a message fit to show to a person. */
export class ZipError extends Error {}

export interface ZipLimits {
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
}

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly crc32: number;
  readonly localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const MAX_COMMENT = 0xffff;

function u16(bytes: Uint8Array, at: number): number {
  return bytes[at]! | (bytes[at + 1]! << 8);
}
function u32(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
  );
}

let crcTable: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** An entry name with `\` read as `/` and a leading `./` or `/` removed (for string comparison only). */
export function normalizeEntryName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
}

/** Reads the central directory. Throws `ZipError` when the bytes are not a complete, supported ZIP archive. */
export function readZipDirectory(bytes: Uint8Array, limits: ZipLimits): ZipEntry[] {
  if (bytes.length > limits.maxArchiveBytes) {
    throw new ZipError(`The archive is too large (over ${limits.maxArchiveBytes} bytes).`);
  }
  if (bytes.length < EOCD_MIN_SIZE) {
    throw new ZipError('The file is too short to be a ZIP archive; it may be truncated.');
  }
  let eocd = -1;
  const lowest = Math.max(0, bytes.length - EOCD_MIN_SIZE - MAX_COMMENT);
  for (let at = bytes.length - EOCD_MIN_SIZE; at >= lowest; at -= 1) {
    if (u32(bytes, at) === EOCD_SIGNATURE) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) {
    throw new ZipError(
      'The end of the ZIP archive is missing; the file is damaged or was not fully copied.',
    );
  }
  const diskNumber = u16(bytes, eocd + 4);
  const entryCount = u16(bytes, eocd + 10);
  const directorySize = u32(bytes, eocd + 12);
  const directoryOffset = u32(bytes, eocd + 16);
  if (diskNumber !== 0 || u16(bytes, eocd + 6) !== 0) {
    throw new ZipError('Multi-part ZIP archives are not supported.');
  }
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new ZipError('ZIP64 archives are not supported.');
  }
  if (entryCount > limits.maxEntries) {
    throw new ZipError(
      `The archive has too many entries (${entryCount}; the limit is ${limits.maxEntries}).`,
    );
  }
  if (directoryOffset + directorySize > eocd) {
    throw new ZipError('The ZIP directory points outside the file; the file is damaged.');
  }

  const entries: ZipEntry[] = [];
  let at = directoryOffset;
  for (let n = 0; n < entryCount; n += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== CENTRAL_SIGNATURE) {
      throw new ZipError('The ZIP directory is damaged.');
    }
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > bytes.length) throw new ZipError('The ZIP directory is damaged.');
    entries.push({
      name: decodeUtf8(bytes, at + 46, at + 46 + nameLength),
      flags: u16(bytes, at + 8),
      method: u16(bytes, at + 10),
      crc32: u32(bytes, at + 16),
      compressedSize: u32(bytes, at + 20),
      uncompressedSize: u32(bytes, at + 24),
      localHeaderOffset: u32(bytes, at + 42),
    });
    at = next;
  }
  return entries;
}

/** The (decompressed) bytes of one entry. Throws `ZipError` if it is unsupported, corrupt, or larger than `maxBytes`. */
export function extractZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): Uint8Array {
  const label = `"${entry.name}"`;
  if ((entry.flags & 0x1) !== 0 || (entry.flags & 0x40) !== 0) {
    throw new ZipError(`The entry ${label} is encrypted; encrypted archives are not supported.`);
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipError(
      `The entry ${label} uses compression method ${entry.method}; only stored and DEFLATE are supported.`,
    );
  }
  if (entry.uncompressedSize > maxBytes) {
    throw new ZipError(
      `The entry ${label} is too large (${entry.uncompressedSize} bytes; the limit is ${maxBytes}).`,
    );
  }
  const header = entry.localHeaderOffset;
  if (header + 30 > bytes.length || u32(bytes, header) !== LOCAL_SIGNATURE) {
    throw new ZipError(`The entry ${label} is damaged (its header is missing).`);
  }
  const dataStart = header + 30 + u16(bytes, header + 26) + u16(bytes, header + 28);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new ZipError(`The entry ${label} is cut short; the file is truncated or damaged.`);
  }

  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) {
      throw new ZipError(`The entry ${label} is damaged (its sizes disagree).`);
    }
    data = bytes.subarray(dataStart, dataEnd);
  } else {
    try {
      data = inflateRaw(bytes, dataStart, dataEnd, entry.uncompressedSize, entry.uncompressedSize);
    } catch (error) {
      if (error instanceof InflateTooLargeError) {
        throw new ZipError(
          `The entry ${label} expands to more than the ${entry.uncompressedSize} bytes it declares; the file is damaged or unsafe.`,
        );
      }
      if (error instanceof InflateError) {
        throw new ZipError(`The entry ${label} is damaged: ${error.message}`);
      }
      throw error;
    }
    if (data.length !== entry.uncompressedSize) {
      throw new ZipError(
        `The entry ${label} is damaged (it expands to ${data.length} bytes, not ${entry.uncompressedSize}).`,
      );
    }
  }
  if (crc32(data) !== entry.crc32) {
    throw new ZipError(`The entry ${label} is damaged (its checksum does not match).`);
  }
  return data;
}
