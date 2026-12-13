/**
 * The file-reading glue for the ABC Notation tab's import, with no native
 * imports so Vitest can test it: the mobile counterpart of
 * `apps/desktop/src/sheet-music-file.ts` (same messages for the same situations).
 *
 * The tab imports ABC (`.abc`, `.txt`), MusicXML (`.musicxml`, `.xml`) and
 * compressed MusicXML (`.mxl`). Every picked file is read as **bytes**
 * (`File.arrayBuffer()` from `expo-file-system`, see `abc-file-picker.ts`: no
 * base64, no `atob`, no `Buffer`, no `TextDecoder`) and handed to
 * `packages/core`'s `parseSheetMusic`, which decides the format by content (the
 * name is only a tie-breaker) and decodes UTF-8 / UTF-16 itself.
 *
 * The size limit is core's `MAX_SHEET_MUSIC_BYTES`. It is applied twice: before
 * reading, when the picker reports a size, and again on the bytes
 * (`parseSheetMusicBytes`), since a reported size can be wrong or absent.
 */

import { MAX_SHEET_MUSIC_BYTES, parseSheetMusic, type AbcTune } from '@violin/core';

/** The part of an `expo-file-system` `File` the reader needs. */
export interface PickedFileLike {
  readonly name: string;
  /** Size in bytes, if the platform reports it. */
  readonly size?: number | undefined;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface PickedSheetMusic {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export type SheetMusicFileResult =
  | { readonly ok: true; readonly tunes: readonly AbcTune[]; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly error: string };

function tooLarge(name: string): string {
  return `"${name}" is too large to be a sheet-music file (over ${Math.round(MAX_SHEET_MUSIC_BYTES / 1_000_000)} MB).`;
}

/**
 * Reads a picked file's bytes. Throws an `Error` whose message is fit to show the user: a file over
 * the size limit is refused *before* it is read, and an unreadable one is named.
 */
export async function readPickedFileBytes(file: PickedFileLike): Promise<PickedSheetMusic> {
  if (file.size !== undefined && file.size > MAX_SHEET_MUSIC_BYTES) {
    throw new Error(tooLarge(file.name));
  }
  try {
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch (err) {
    throw new Error(
      `Could not read "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

/** Parses a file's bytes (any supported format). Never throws: failures are `{ ok: false, error }`. */
export function parseSheetMusicBytes(name: string, bytes: Uint8Array): SheetMusicFileResult {
  if (bytes.length > MAX_SHEET_MUSIC_BYTES) return { ok: false, error: tooLarge(name) };
  const result = parseSheetMusic({ name, bytes });
  if (result.tunes.length === 0) {
    return {
      ok: false,
      error:
        result.warnings.length > 0 ? result.warnings.join(' ') : `"${name}" has no music in it.`,
    };
  }
  return { ok: true, tunes: result.tunes, warnings: result.warnings };
}
