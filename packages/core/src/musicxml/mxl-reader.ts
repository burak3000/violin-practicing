/**
 * Reads a compressed MusicXML file (`.mxl`): a ZIP archive whose
 * `META-INF/container.xml` names the score file (the `rootfile`). Returns the
 * score's text, ready for `parseMusicXml`.
 *
 * ## Choosing the score file
 *
 * 1. The first `<rootfile>` of `META-INF/container.xml` that is not clearly a
 *    non-XML file (a PDF or image listed next to the score, as MuseScore
 *    exports do): its `media-type`, when given, must mention XML; otherwise its
 *    path must end in `.xml` or `.musicxml`. A named file that is missing from
 *    the archive is an error (no guessing).
 * 2. If the container is missing, unreadable or names no usable file: the first
 *    entry outside `META-INF/` whose name ends in `.xml` or `.musicxml`, with a
 *    note that the container was not used.
 *
 * Only `container.xml` and the chosen score are ever inflated. Limits: see
 * `zip-reader.ts`; this file adds the caps for the archive (`MAX_MXL_BYTES`),
 * the entry count, the score (`MAX_MXL_SCORE_BYTES`) and the container.
 *
 * Never throws: failures come back as `{ ok: false, error }`.
 */

import { childrenNamed, firstChild, readXml } from './xml-reader.js';
import {
  ZipError,
  extractZipEntry,
  normalizeEntryName,
  readZipDirectory,
  type ZipEntry,
} from './zip-reader.js';
import { decodeXmlBytes } from './xml-text.js';

/** Largest `.mxl` archive accepted, in bytes. */
export const MAX_MXL_BYTES = 40_000_000;
/** Most entries in the archive. A real `.mxl` has 2-5. */
export const MAX_MXL_ENTRIES = 1000;
/** Largest score file accepted once inflated, in bytes. */
export const MAX_MXL_SCORE_BYTES = 48_000_000;
/** Largest `container.xml` accepted once inflated, in bytes. */
export const MAX_MXL_CONTAINER_BYTES = 1_000_000;

const CONTAINER_PATH = 'meta-inf/container.xml';

export type MxlReadResult =
  | {
      readonly ok: true;
      /** The score's text (UTF-8 / UTF-16 decoded, BOM removed). */
      readonly text: string;
      /** Where the score sits in the archive. */
      readonly rootPath: string;
      /** Things worth telling the user (for example "the container was not used"). */
      readonly notes: readonly string[];
    }
  | { readonly ok: false; readonly error: string };

const XML_NAME = /\.(xml|musicxml)$/i;

/** The score path named by `container.xml`, or `undefined` when it names none we can use. */
function rootfileFromContainer(containerText: string): string | undefined {
  const parsed = readXml(containerText);
  if (!parsed.ok) return undefined;
  const rootfiles = firstChild(parsed.root, 'rootfiles');
  if (!rootfiles) return undefined;
  for (const rootfile of childrenNamed(rootfiles, 'rootfile')) {
    const path = rootfile.attributes['full-path']?.trim();
    if (!path) continue;
    const media = rootfile.attributes['media-type']?.trim();
    const usable = media ? /xml/i.test(media) : XML_NAME.test(path);
    if (usable) return path;
  }
  return undefined;
}

export function readMxl(bytes: Uint8Array): MxlReadResult {
  try {
    return readMxlUnchecked(bytes);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof ZipError ? error.message : 'The archive could not be read.',
    };
  }
}

function readMxlUnchecked(bytes: Uint8Array): MxlReadResult {
  const entries = readZipDirectory(bytes, {
    maxArchiveBytes: MAX_MXL_BYTES,
    maxEntries: MAX_MXL_ENTRIES,
  });
  const byName = new Map<string, ZipEntry>();
  for (const entry of entries) {
    const key = normalizeEntryName(entry.name).toLowerCase();
    if (!byName.has(key)) byName.set(key, entry);
  }

  const notes: string[] = [];
  let rootEntry: ZipEntry | undefined;

  const container = byName.get(CONTAINER_PATH);
  if (container) {
    let named: string | undefined;
    try {
      const containerBytes = extractZipEntry(bytes, container, MAX_MXL_CONTAINER_BYTES);
      const decoded = decodeXmlBytes(containerBytes);
      named = decoded.ok ? rootfileFromContainer(decoded.text) : undefined;
    } catch (error) {
      if (!(error instanceof ZipError)) throw error;
    }
    if (named !== undefined) {
      rootEntry = byName.get(normalizeEntryName(named).toLowerCase());
      if (rootEntry === undefined) {
        return {
          ok: false,
          error: `The archive's META-INF/container.xml names "${named}", which is not in the archive.`,
        };
      }
    } else {
      notes.push('META-INF/container.xml names no usable score file; the first XML file was used.');
    }
  } else {
    notes.push('The archive has no META-INF/container.xml; the first XML file was used.');
  }

  if (rootEntry === undefined) {
    rootEntry = entries.find((entry) => {
      const name = normalizeEntryName(entry.name);
      return !/^meta-inf\//i.test(name) && !name.endsWith('/') && XML_NAME.test(name);
    });
    if (rootEntry === undefined) {
      return {
        ok: false,
        error:
          'No MusicXML score was found in the archive (no META-INF/container.xml rootfile and no .xml or .musicxml file).',
      };
    }
  }

  const rootPath = normalizeEntryName(rootEntry.name);
  const scoreBytes = extractZipEntry(bytes, rootEntry, MAX_MXL_SCORE_BYTES);
  const decoded = decodeXmlBytes(scoreBytes);
  if (!decoded.ok) return { ok: false, error: decoded.error };
  return { ok: true, text: decoded.text, rootPath, notes };
}
