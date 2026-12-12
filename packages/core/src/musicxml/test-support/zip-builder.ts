/**
 * Test-only ZIP writer (uses Node's zlib, so it is never imported by shipped
 * code). It can write a healthy archive like the ones MuseScore and Finale
 * produce, and deliberately flawed ones: a wrong checksum, a lying size, an
 * "encrypted" flag, an unsupported compression method, a missing end record, a
 * cut-short file. Also bundled by `scripts/musicxml-mxl-fixtures.mjs`.
 */

import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../zip-reader.js';

export interface ZipEntrySpec {
  readonly name: string;
  /** Text (written as UTF-8) or bytes. */
  readonly data: Uint8Array | string;
  /** Default `'deflate'`. A number writes that method id with `data` as-is (to fake an unsupported method). */
  readonly method?: 'deflate' | 'store' | number;
  readonly level?: number;
  /** General-purpose flags (bit 0 = encrypted). Default 0. */
  readonly flags?: number;
  /** Writes a CRC-32 that does not match the data. */
  readonly wrongCrc?: boolean;
  /** Writes this uncompressed size in the directory instead of the true one. */
  readonly declaredSize?: number;
  /** Writes this compressed size in the directory instead of the true one (an entry that runs past the end of the file). */
  readonly declaredCompressedSize?: number;
}

export interface ZipOptions {
  /** Leave out the end-of-central-directory record (as a truncated download does). */
  readonly omitEnd?: boolean;
  readonly comment?: string;
}

function bytesOf(data: Uint8Array | string): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

function u16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}
function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

export function buildZip(entries: readonly ZipEntrySpec[], options: ZipOptions = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array | number[]): void => {
    parts.push(Uint8Array.from(bytes));
    offset += bytes.length;
  };
  const directory: Array<{
    spec: ZipEntrySpec;
    header: number;
    crc: number;
    method: number;
    compressed: number;
    size: number;
  }> = [];

  for (const spec of entries) {
    const raw = bytesOf(spec.data);
    const method =
      spec.method === undefined || spec.method === 'deflate'
        ? 8
        : spec.method === 'store'
          ? 0
          : spec.method;
    const compressed: Uint8Array =
      method === 8 ? deflateRawSync(raw, { level: spec.level ?? 6 }) : raw;
    const name = new TextEncoder().encode(spec.name);
    const crc = spec.wrongCrc ? (crc32(raw) ^ 0xdeadbeef) >>> 0 : crc32(raw);
    const size = spec.declaredSize ?? raw.length;
    directory.push({ spec, header: offset, crc, method, compressed: compressed.length, size });
    push([
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(spec.flags ?? 0),
      ...u16(method),
      ...u16(0),
      ...u16(0x21),
      ...u32(crc),
      ...u32(compressed.length),
      ...u32(size),
      ...u16(name.length),
      ...u16(0),
    ]);
    push(name);
    push(compressed);
  }

  const directoryStart = offset;
  for (const item of directory) {
    const name = new TextEncoder().encode(item.spec.name);
    push([
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(item.spec.flags ?? 0),
      ...u16(item.method),
      ...u16(0),
      ...u16(0x21),
      ...u32(item.crc),
      ...u32(item.spec.declaredCompressedSize ?? item.compressed),
      ...u32(item.size),
      ...u16(name.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(item.header),
    ]);
    push(name);
  }
  const directorySize = offset - directoryStart;
  if (!options.omitEnd) {
    const comment = new TextEncoder().encode(options.comment ?? '');
    push([
      ...u32(0x06054b50),
      ...u16(0),
      ...u16(0),
      ...u16(entries.length),
      ...u16(entries.length),
      ...u32(directorySize),
      ...u32(directoryStart),
      ...u16(comment.length),
    ]);
    push(comment);
  }
  const out = new Uint8Array(offset);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A `container.xml` like MuseScore's: the score, plus a PDF rendering listed after it. */
export function museScoreContainer(scorePath: string, extra = ''): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<container>\n  <rootfiles>\n' +
    `    <rootfile full-path="${scorePath}" media-type="application/vnd.recordare.musicxml+xml"/>\n` +
    extra +
    '  </rootfiles>\n</container>\n'
  );
}
