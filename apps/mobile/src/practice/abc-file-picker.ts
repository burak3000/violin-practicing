/**
 * The real `AbcFilePicker` for the mobile ABC Notation mode: shows the
 * system document picker (Files app on iOS, the system picker on Android) and
 * reads the chosen file as **bytes**, using `expo-file-system`'s own picker
 * (`File.pickFileAsync`) and `File.arrayBuffer()` -- both already used before
 * MusicXML support, so no new native module and no dev-client rebuild. Bytes
 * (not text) because a compressed `.mxl` is a ZIP archive; `packages/core`'s
 * `parseSheetMusic` decides what the file is and decodes text itself.
 *
 * Kept out of `abc-practice-controller.ts` so that module stays free of any
 * native-module import and unit-testable under Vitest; the size guard and the
 * error messages are in `sheet-music-file.ts` for the same reason.
 *
 * Not restricted by MIME type: `.abc` has no registered type on iOS, and
 * Android file providers label it inconsistently (`text/plain`,
 * `text/vnd.abc`, `application/octet-stream`); `.musicxml` and `.mxl` have no
 * reliable types either (`.mxl` is often `application/octet-stream` or
 * `application/zip`). Filtering would hide the very files the user is looking
 * for. `parseSheetMusic` is what decides whether a file really is sheet music,
 * and it says so clearly if it isn't.
 */

import { File } from 'expo-file-system';
import type { AbcFilePicker } from './abc-practice-controller';
import { readPickedFileBytes } from './sheet-music-file';

export const pickAbcFile: AbcFilePicker = async () => {
  const picked = await File.pickFileAsync();
  if (picked.canceled) return undefined;
  return readPickedFileBytes(picked.result);
};
