import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_SHEET_MUSIC_BYTES } from '@violin/core';
import {
  AbcPracticeController,
  type AbcFilePicker,
  type AbcPracticeViewState,
} from './abc-practice-controller';
import { parseSheetMusicBytes, readPickedFileBytes, type PickedFileLike } from './sheet-music-file';

/**
 * The MusicXML fixtures are the ones `packages/core` tests use, read by path rather than copied: one
 * set of files (including the `.mxl` written by Info-ZIP, an independent writer) stays the single
 * source of truth, and a change to them shows up here as well. The cost is a path across packages.
 */
const FIXTURES = fileURLToPath(
  new URL('../../../../packages/core/src/musicxml/test-fixtures/', import.meta.url),
);
const fixtureBytes = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(`${FIXTURES}${name}`));
const text = (value: string): Uint8Array => new TextEncoder().encode(value);

const MINUET_SUMMARY =
  'Little minuet · key G · 3/4\n11 notes, F♯4 to D5\nD5 G4 A4 B4 C5 D5 B4 A4 G4 F♯4 G4';
const ABC = 'X:1\nT:Scale\nK:G\nG, A, B, C D\n';

function importState(state: AbcPracticeViewState) {
  if (state.phase !== 'import') throw new Error(`expected import phase, got ${state.phase}`);
  return state;
}
const noPicker: AbcFilePicker = async () => undefined;

function fileLike(name: string, bytes: Uint8Array, size = bytes.length): PickedFileLike {
  return {
    name,
    size,
    arrayBuffer: () =>
      Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
      ),
  };
}

describe('readPickedFileBytes (what the real picker does with the chosen file)', () => {
  it('returns the file bytes untouched, with its name', async () => {
    const original = fixtureBytes('minuet.mxl');
    const picked = await readPickedFileBytes(fileLike('minuet.mxl', original));
    expect(picked.name).toBe('minuet.mxl');
    expect(Array.from(picked.bytes)).toEqual(Array.from(original));
  });

  it('refuses an oversize file from its reported size, without reading it', async () => {
    let read = false;
    const file: PickedFileLike = {
      name: 'huge.mxl',
      size: MAX_SHEET_MUSIC_BYTES + 1,
      arrayBuffer: () => {
        read = true;
        return Promise.resolve(new ArrayBuffer(0));
      },
    };
    await expect(readPickedFileBytes(file)).rejects.toThrow(
      '"huge.mxl" is too large to be a sheet-music file (over 40 MB).',
    );
    expect(read).toBe(false);
  });

  it('reads a file that reports no size (the byte check comes later)', async () => {
    const picked = await readPickedFileBytes({
      name: 'a.abc',
      arrayBuffer: () => Promise.resolve(text(ABC).buffer as ArrayBuffer),
    });
    expect(picked.bytes.length).toBe(ABC.length);
  });

  it('names the file when it cannot be read', async () => {
    await expect(
      readPickedFileBytes({
        name: 'gone.abc',
        size: 4,
        arrayBuffer: () => Promise.reject(new Error('permission denied')),
      }),
    ).rejects.toThrow('Could not read "gone.abc": permission denied');
  });
});

describe('parseSheetMusicBytes', () => {
  it('reads ABC, MusicXML, and both .mxl archives to the same tune (and ABC as before)', () => {
    const summaries = new Set<number>();
    for (const name of ['hand-written-minuet.musicxml', 'minuet.mxl', 'minuet-info-zip.mxl']) {
      const result = parseSheetMusicBytes(name, fixtureBytes(name));
      expect(result.ok, name).toBe(true);
      if (result.ok) {
        expect(result.tunes).toHaveLength(1);
        summaries.add(result.tunes[0]!.voices[0]!.notes.length);
      }
    }
    expect([...summaries]).toEqual([11]);
    const abc = parseSheetMusicBytes('scale.abc', text(ABC));
    expect(abc.ok && abc.tunes[0]!.voices[0]!.notes).toEqual([55, 57, 59, 60, 62]);
  });

  it('decides by content: a MusicXML file named .txt and a ZIP named .abc both work', () => {
    expect(
      parseSheetMusicBytes('minuet.txt', fixtureBytes('hand-written-minuet.musicxml')).ok,
    ).toBe(true);
    expect(parseSheetMusicBytes('minuet.abc', fixtureBytes('minuet.mxl')).ok).toBe(true);
  });

  it('gives an error message, never an exception, for empty, garbage and oversize files', () => {
    const cases: Array<[string, Uint8Array, RegExp]> = [
      ['empty.abc', new Uint8Array(0), /file is empty/],
      ['cover.mxl', Uint8Array.from({ length: 600 }, (_, i) => (i * 7) & 0xff), /binary data/],
      ['notes.txt', text('shopping list'), /No ABC tune/],
      ['broken.musicxml', text('<score-partwise><part>'), /not valid MusicXML/],
      ['cut.mxl', fixtureBytes('minuet.mxl').subarray(0, 800), /compressed MusicXML/],
    ];
    for (const [name, bytes, pattern] of cases) {
      const result = parseSheetMusicBytes(name, bytes);
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.error, name).toMatch(pattern);
    }
    const big = { length: MAX_SHEET_MUSIC_BYTES + 1 } as Uint8Array; // never read: the length check comes first
    expect(parseSheetMusicBytes('big.mxl', big)).toEqual({
      ok: false,
      error: '"big.mxl" is too large to be a sheet-music file (over 40 MB).',
    });
  });
});

describe('AbcPracticeController: loading MusicXML and .mxl bytes', () => {
  it('loads a MusicXML file: summary, tune label, tempo, Start enabled, no warnings', () => {
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('minuet.musicxml', fixtureBytes('hand-written-minuet.musicxml'));
    const state = importState(controller.getViewState());
    expect(state.fileName).toBe('minuet.musicxml');
    expect(state.tunes).toEqual([{ index: 0, label: '1: Little minuet' }]);
    expect(state.selectedTuneIndex).toBe(0);
    expect(state.summaryText).toBe(MINUET_SUMMARY);
    expect(state.warnings).toEqual([]);
    expect(state.error).toBeUndefined();
    expect(state.canStart).toBe(true);
    expect(state.tempo?.settings.writtenBpm).toBe(116);
  });

  it('loads a compressed .mxl exactly like the plain file', () => {
    for (const name of ['minuet.mxl', 'minuet-info-zip.mxl']) {
      const controller = new AbcPracticeController(noPicker);
      controller.loadBytes(name, fixtureBytes(name));
      const state = importState(controller.getViewState());
      expect(state.fileName).toBe(name);
      expect(state.summaryText).toBe(MINUET_SUMMARY);
      expect(state.canStart).toBe(true);
    }
  });

  it('starts a Wait-for-me session on the first note of a MusicXML piece (the pickup D5)', () => {
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('minuet.mxl', fixtureBytes('minuet.mxl'));
    controller.start();
    const view = controller.getViewState();
    expect(view.phase).toBe('session');
    if (view.phase === 'session' && view.session.kind === 'active') {
      expect(view.session.targetNoteLabel).toBe('D5');
    }
  });

  it('keeps loadText working for ABC text, with the same state as loading the same ABC as bytes', () => {
    const a = new AbcPracticeController(noPicker);
    a.loadText('scale.abc', ABC);
    const b = new AbcPracticeController(noPicker);
    b.loadBytes('scale.abc', text(ABC));
    expect(b.getViewState()).toEqual(a.getViewState());
    expect(importState(a.getViewState()).summaryText).toBe(
      'Scale · key G\n5 notes, G3 to D4\nG3 A3 B3 C4 D4',
    );
  });

  it('shows the parser warning for a multi-part file: the first part is practiced and the warning is in the view state', () => {
    const part = (id: string, step: string) =>
      `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>${step}</step><octave>5</octave></pitch><duration>16</duration></note></measure></part>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Violin I</part-name></score-part><score-part id="P2"><part-name>Violin II</part-name></score-part></part-list>${part('P1', 'E')}${part('P2', 'C')}</score-partwise>`;
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('duet.musicxml', text(xml));
    const state = importState(controller.getViewState());
    expect(state.summaryText).toContain('1 notes, E5 to E5');
    expect(state.warnings).toEqual([
      'This piece has 2 parts (P1 (Violin I), P2 (Violin II)); the first one (P1) is used for practice.',
    ]);
    expect(state.canStart).toBe(true);
  });

  it('reports errors for bad files and clears the previous tune; a later good file recovers', () => {
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('minuet.mxl', fixtureBytes('minuet.mxl'));
    for (const [name, bytes, pattern] of [
      ['garbage.mxl', Uint8Array.from({ length: 300 }, (_, i) => (i * 13) & 0xff), /binary data/],
      ['empty.musicxml', new Uint8Array(0), /file is empty/],
    ] as const) {
      controller.loadBytes(name, bytes);
      const state = importState(controller.getViewState());
      expect(state.error).toMatch(pattern);
      expect(state.tunes).toEqual([]);
      expect(state.canStart).toBe(false);
      expect(state.summaryText).toBe('');
      expect(state.fileName).toBe(name);
    }
    controller.loadBytes('minuet.musicxml', fixtureBytes('hand-written-minuet.musicxml'));
    const recovered = importState(controller.getViewState());
    expect(recovered.error).toBeUndefined();
    expect(recovered.canStart).toBe(true);
  });

  it('refuses an oversize byte array with the size message', () => {
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('big.mxl', { length: MAX_SHEET_MUSIC_BYTES + 1 } as Uint8Array);
    expect(importState(controller.getViewState()).error).toBe(
      '"big.mxl" is too large to be a sheet-music file (over 40 MB).',
    );
  });

  it('resets the transposition and the tempo when a new file is loaded', () => {
    const controller = new AbcPracticeController(noPicker);
    controller.loadBytes('minuet.mxl', fixtureBytes('minuet.mxl'));
    controller.setTranspose(12);
    controller.setTempo(90);
    controller.loadBytes('minuet.musicxml', fixtureBytes('hand-written-minuet.musicxml'));
    const state = importState(controller.getViewState());
    expect(state.transposeSemitones).toBe(0);
    expect(state.tempo?.settings.bpm).toBe(116);
  });

  it('importFile loads what the picker returns as bytes, and still accepts a text result', async () => {
    const withBytes = new AbcPracticeController(async () => ({
      name: 'minuet.mxl',
      bytes: fixtureBytes('minuet.mxl'),
    }));
    await withBytes.importFile();
    expect(importState(withBytes.getViewState())).toMatchObject({
      fileName: 'minuet.mxl',
      loading: false,
      canStart: true,
      summaryText: MINUET_SUMMARY,
    });

    const withText = new AbcPracticeController(async () => ({ name: 'scale.abc', text: ABC }));
    await withText.importFile();
    expect(importState(withText.getViewState()).canStart).toBe(true);
  });

  it("importFile shows the picker's size error for a file it refused to read", async () => {
    const controller = new AbcPracticeController(async () => {
      throw new Error('"huge.mxl" is too large to be a sheet-music file (over 40 MB).');
    });
    await controller.importFile();
    expect(importState(controller.getViewState()).error).toContain(
      'too large to be a sheet-music file',
    );
  });
});
