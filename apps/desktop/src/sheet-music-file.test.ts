import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MAX_SHEET_MUSIC_BYTES,
  abcPracticeSummary,
  abcTuneLabel,
  buildAbcPracticeSequence,
} from '@violin/core';
import { SHEET_MUSIC_ACCEPT, readSheetMusicFile, type PickedFile } from './sheet-music-file.js';

const FIXTURES = fileURLToPath(
  new URL('../../../packages/core/src/musicxml/test-fixtures/', import.meta.url),
);

/** A stand-in for a `File`: only the three members `readSheetMusicFile` uses. */
function picked(name: string, data: Uint8Array | string): PickedFile {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return {
    name,
    size: bytes.length,
    arrayBuffer: () =>
      Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
      ),
  };
}
const fixture = (name: string) => picked(name, readFileSync(`${FIXTURES}${name}`));

describe('readSheetMusicFile', () => {
  it('reads an ABC file as before', async () => {
    const result = await readSheetMusicFile(
      picked('tune.abc', 'X:1\nT:Two\nM:4/4\nL:1/4\nK:G\nG A B c |]\n'),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tunes).toHaveLength(1);
    expect(result.tunes[0]!.voices[0]!.notes).toEqual([67, 69, 71, 72]);
    expect(result.warnings).toEqual([]);
  });

  it('reads a MusicXML file, a compressed .mxl and an .mxl by another writer to the same tune', async () => {
    const summaries: string[] = [];
    for (const name of ['hand-written-minuet.musicxml', 'minuet.mxl', 'minuet-info-zip.mxl']) {
      const result = await readSheetMusicFile(fixture(name));
      expect(result.ok, name).toBe(true);
      if (!result.ok) continue;
      expect(result.tunes).toHaveLength(1);
      const tune = result.tunes[0]!;
      const built = buildAbcPracticeSequence(tune);
      expect(built.status).toBe('ok');
      summaries.push(abcPracticeSummary(tune, built));
      expect(abcTuneLabel(tune)).toBe('1: Little minuet');
    }
    expect(new Set(summaries).size).toBe(1);
    expect(summaries[0]).toBe(
      'Little minuet · key G · 3/4\n11 notes, F♯4 to D5\nD5 G4 A4 B4 C5 D5 B4 A4 G4 F♯4 G4',
    );
  });

  it('detects the format by content, not by the name', async () => {
    const xml = readFileSync(`${FIXTURES}hand-written-minuet.musicxml`);
    const mxl = readFileSync(`${FIXTURES}minuet.mxl`);
    for (const [name, data] of [
      ['minuet.txt', xml],
      ['minuet.abc', xml],
      ['score.xml', mxl],
      ['score.abc', mxl],
    ] as const) {
      const result = await readSheetMusicFile(picked(name, data));
      expect(result.ok, name).toBe(true);
    }
  });

  it('gives an error, not an exception, for files that cannot be music', async () => {
    const cases: Array<[PickedFile, RegExp]> = [
      [picked('empty.abc', ''), /empty/],
      [
        picked(
          'photo.png',
          Uint8Array.from({ length: 500 }, (_, i) => (i * 7) & 0xff),
        ),
        /binary data/,
      ],
      [picked('notes.txt', 'just some words'), /No ABC tune/],
      [picked('broken.musicxml', '<score-partwise><part>'), /not valid MusicXML/],
      [picked('page.xml', '<html/>'), /not a MusicXML score/],
      [picked('x.mxl', 'PK\u0003\u0004 truncated'), /compressed MusicXML/],
    ];
    for (const [file, pattern] of cases) {
      const result = await readSheetMusicFile(file);
      expect(result.ok, file.name).toBe(false);
      if (!result.ok) expect(result.error, file.name).toMatch(pattern);
    }
  });

  it('refuses a file over the size limit without reading it', async () => {
    let read = false;
    const huge: PickedFile = {
      name: 'huge.mxl',
      size: MAX_SHEET_MUSIC_BYTES + 1,
      arrayBuffer: () => {
        read = true;
        return Promise.resolve(new ArrayBuffer(0));
      },
    };
    const result = await readSheetMusicFile(huge);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok)
      expect(result.error).toMatch(/"huge.mxl" is too large to be a sheet-music file/);
    expect(read).toBe(false);
  });

  it('reports a file the browser could not read', async () => {
    const result = await readSheetMusicFile({
      name: 'gone.abc',
      size: 10,
      arrayBuffer: () => Promise.reject(new Error('permission denied')),
    });
    expect(result).toEqual({ ok: false, error: 'Could not read "gone.abc": permission denied' });
  });

  it('keeps a multi-part MusicXML as one tune whose first part is practiced, with the parser warning', async () => {
    const part = (id: string, pitch: string) =>
      `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>${pitch}</step><octave>5</octave></pitch><duration>16</duration></note></measure></part>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Violin I</part-name></score-part><score-part id="P2"><part-name>Violin II</part-name></score-part></part-list>${part('P1', 'E')}${part('P2', 'C')}</score-partwise>`;
    const result = await readSheetMusicFile(picked('duet.musicxml', xml));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tunes).toHaveLength(1);
    expect(result.tunes[0]!.voices.map((v) => v.name)).toEqual(['Violin I', 'Violin II']);
    expect(result.tunes[0]!.warnings.join(' ')).toMatch(
      /the first one \(P1\) is used for practice/,
    );
    const built = buildAbcPracticeSequence(result.tunes[0]!, { transposeSemitones: 0 });
    expect(built.status === 'ok' && built.voiceId).toBe('P1');
  });
});

describe('the file input in index.html', () => {
  const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');

  it('accepts exactly what SHEET_MUSIC_ACCEPT lists (ABC, MusicXML and .mxl)', () => {
    const accept = /id="abc-file-input"\s+accept="([^"]*)"/.exec(html)?.[1];
    expect(accept).toBe(SHEET_MUSIC_ACCEPT);
    for (const extension of ['.abc', '.txt', '.musicxml', '.xml', '.mxl']) {
      expect(accept!.split(',')).toContain(extension);
    }
  });

  it('says "ABC or MusicXML" where it means the files, and keeps the tab name', () => {
    expect(html).toContain('<summary>Sheet music (ABC or MusicXML file)</summary>');
    expect(html).toContain('Import sheet music…');
    expect(html).not.toContain('Import ABC file');
    expect(html).toMatch(/id="mode-tab-abc"[^>]*>\s*ABC Notation\s*</);
  });
});
