/**
 * Reading a picked sheet-music file for the ABC Notation tab: any of ABC
 * (`.abc`, `.txt`), MusicXML (`.musicxml`, `.xml`) and compressed MusicXML
 * (`.mxl`). The file is read as bytes and handed to `packages/core`'s
 * `parseSheetMusic`, which decides the format from the content (the name is only
 * a tie-breaker) and returns the same result for all of them.
 *
 * This is a small function of its own, taking only the three things it needs
 * from a `File`, so it can be tested without a DOM (`sheet-music-file.test.ts`).
 * No platform APIs: the picked `File` is a plain renderer-side Web API in
 * Electron, so there is no IPC or preload bridge.
 */

import { MAX_SHEET_MUSIC_BYTES, parseSheetMusic, type AbcTune } from '@violin/core';

/** The part of a `File` this needs. */
export interface PickedFile {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type SheetMusicFileResult =
  | {
      readonly ok: true;
      readonly tunes: readonly AbcTune[];
      /** File-level warnings (per-tune warnings are on each tune). */
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly error: string };

/** The accept list of the file input, in one place (the HTML mirrors it). */
export const SHEET_MUSIC_ACCEPT =
  '.abc,.txt,.musicxml,.xml,.mxl,text/plain,text/vnd.abc,application/xml,text/xml,application/vnd.recordare.musicxml,application/vnd.recordare.musicxml+xml';

/**
 * Reads and parses a picked file. Never throws: an unreadable, oversize or
 * unusable file is `{ ok: false, error }` with a message fit to show.
 */
export async function readSheetMusicFile(file: PickedFile): Promise<SheetMusicFileResult> {
  if (file.size > MAX_SHEET_MUSIC_BYTES) {
    return {
      ok: false,
      error: `"${file.name}" is too large to be a sheet-music file (over ${Math.round(MAX_SHEET_MUSIC_BYTES / 1_000_000)} MB).`,
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return {
      ok: false,
      error: `Could not read "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const result = parseSheetMusic({ name: file.name, bytes });
  if (result.tunes.length === 0) {
    return {
      ok: false,
      error:
        result.warnings.length > 0
          ? result.warnings.join(' ')
          : `"${file.name}" has no music in it.`,
    };
  }
  return { ok: true, tunes: result.tunes, warnings: result.warnings };
}
