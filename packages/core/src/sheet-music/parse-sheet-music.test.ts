import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAbc } from '../abc/abc-parser.js';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import { parseMusicXml } from '../musicxml/musicxml-parser.js';
import { buildZip, museScoreContainer } from '../musicxml/test-support/zip-builder.js';
import { readZipDirectory } from '../musicxml/zip-reader.js';
import {
  MAX_SHEET_MUSIC_BYTES,
  detectSheetMusicFormat,
  parseSheetMusic,
} from './parse-sheet-music.js';

const FIXTURES = fileURLToPath(new URL('../musicxml/test-fixtures/', import.meta.url));
const fixture = (name: string): Uint8Array => readFileSync(`${FIXTURES}${name}`);
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const minuet = readFileSync(`${FIXTURES}hand-written-minuet.musicxml`, 'utf8');
const ABC = 'X:1\nT:Test tune\nM:4/4\nL:1/4\nK:G\n!1!G A B c | d2 G2 |]\n';

function utf16(value: string, littleEndian: boolean, bom = true): Uint8Array {
  const out: number[] = bom ? (littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]) : [];
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    out.push(...(littleEndian ? [unit & 0xff, unit >> 8] : [unit >> 8, unit & 0xff]));
  }
  return Uint8Array.from(out);
}

/** Round-trips through JSON so two results compare by value, ignoring nothing else. */
const same = (a: unknown, b: unknown) =>
  expect(JSON.parse(JSON.stringify(a))).toEqual(JSON.parse(JSON.stringify(b)));

describe('parseSheetMusic: ABC', () => {
  it('gives exactly what parseAbc gives for an ABC file, adding no warning', () => {
    const result = parseSheetMusic({ name: 'tune.abc', bytes: text(ABC) });
    same(result, parseAbc(ABC));
    expect(result.tunes[0]!.voices[0]!.notes).toEqual([67, 69, 71, 72, 74, 67]);
    expect(result.warnings).toEqual([]);
  });

  it('is the same for every extension, including none (content decides)', () => {
    for (const name of ['tune.abc', 'tune.txt', 'tune', 'TUNE.ABC', '']) {
      same(parseSheetMusic({ name, bytes: text(ABC) }), parseAbc(ABC));
    }
  });

  it('reads a multi-tune ABC file with a BOM, and UTF-16 ABC', () => {
    const multi = `${ABC}\nX:2\nT:Second\nK:C\nCDEF|\n`;
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...text(multi)]);
    expect(parseSheetMusic({ name: 'multi.abc', bytes: bom }).tunes).toHaveLength(2);
    same(parseSheetMusic({ name: 'a.abc', bytes: utf16(ABC, true) }), parseAbc(ABC));
    same(parseSheetMusic({ name: 'a.abc', bytes: utf16(ABC, false) }), parseAbc(ABC));
  });

  it('keeps ABC non-ASCII text (a title with accents)', () => {
    const result = parseSheetMusic({
      name: 'x.abc',
      bytes: text('X:1\nT:Café – Danse\nK:C\nCDEF|\n'),
    });
    expect(result.tunes[0]!.title).toBe('Café – Danse');
  });

  it('reports "no tune" for plain text, naming what it was read as', () => {
    const result = parseSheetMusic({ name: 'notes.txt', bytes: text('just some words\nand more') });
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/No ABC tune was found/);
    expect(result.warnings.join(' ')).toMatch(/read as ABC notation/);
  });
});

describe('parseSheetMusic: MusicXML', () => {
  it('reads a .musicxml file to the same result as parseMusicXml', () => {
    const result = parseSheetMusic({ name: 'minuet.musicxml', bytes: text(minuet) });
    same(result, parseMusicXml(minuet));
    expect(result.tunes[0]!.title).toBe('Little minuet');
  });

  it('is detected by content whatever the name says (wrong extension)', () => {
    for (const name of ['minuet.abc', 'minuet.txt', 'minuet.mxl', 'minuet', 'minuet.xml']) {
      const result = parseSheetMusic({ name, bytes: text(minuet) });
      expect(result.tunes, name).toHaveLength(1);
      expect(result.tunes[0]!.title).toBe('Little minuet');
    }
  });

  it('skips a BOM and leading white space; reads UTF-16 with and without a BOM', () => {
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...text(`\n  \n${minuet}`)]);
    expect(parseSheetMusic({ name: 'a.xml', bytes: bom }).tunes).toHaveLength(1);
    for (const bytes of [
      utf16(minuet, true),
      utf16(minuet, false),
      utf16(minuet, true, false),
      utf16(minuet, false, false),
    ]) {
      const result = parseSheetMusic({ name: 'a.xml', bytes });
      expect(result.tunes, String(bytes[0])).toHaveLength(1);
      expect(result.tunes[0]!.voices[0]!.notes).toHaveLength(11);
    }
  });

  it('reads a MusicXML file that declares UTF-16 as UTF-16', () => {
    const doc = '<?xml version="1.0" encoding="UTF-16"?>\n' + minuet.replace(/^<\?xml[^>]*\?>/, '');
    expect(parseSheetMusic({ name: 'a.xml', bytes: utf16(doc, true) }).tunes).toHaveLength(1);
  });

  it('refuses a declared encoding other than UTF-8/UTF-16, naming it', () => {
    const latin1 = minuet.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"');
    const result = parseSheetMusic({ name: 'a.xml', bytes: text(latin1) });
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/ISO-8859-1/);
    expect(result.warnings.join(' ')).toMatch(/read as MusicXML/);
  });

  it('says so for XML that is not a score, and for malformed XML', () => {
    const html = parseSheetMusic({ name: 'page.xml', bytes: text('<html><body>hi</body></html>') });
    expect(html.tunes).toEqual([]);
    expect(html.warnings.join(' ')).toMatch(/not a MusicXML score/);
    expect(html.warnings.join(' ')).toMatch(/read as MusicXML/);
    const broken = parseSheetMusic({ name: 'a.musicxml', bytes: text('<score-partwise><part>') });
    expect(broken.tunes).toEqual([]);
    expect(broken.warnings.join(' ')).toMatch(/not valid MusicXML/);
  });
});

describe('parseSheetMusic: compressed MusicXML (.mxl)', () => {
  it('reads both checked-in archives to the same tune as the plain file', () => {
    for (const name of ['minuet.mxl', 'minuet-info-zip.mxl']) {
      const result = parseSheetMusic({ name, bytes: fixture(name) });
      same(result, parseMusicXml(minuet));
      expect(result.tunes[0]!.voices[0]!.notes).toEqual([
        74, 67, 69, 71, 72, 74, 71, 69, 67, 66, 67,
      ]);
    }
  });

  it('is detected by the ZIP signature, whatever the name says (wrong extension)', () => {
    for (const name of ['score.xml', 'score.abc', 'score.txt', 'score', 'score.musicxml']) {
      const result = parseSheetMusic({ name, bytes: fixture('minuet.mxl') });
      expect(result.tunes, name).toHaveLength(1);
    }
  });

  it('can be practiced end to end', () => {
    const tune = parseSheetMusic({ name: 'minuet.mxl', bytes: fixture('minuet.mxl') }).tunes[0]!;
    const sequence = buildAbcPracticeSequence(tune);
    expect(sequence.status).toBe('ok');
    if (sequence.status === 'ok') expect(sequence.piece.pickupWhole).toBe(0.25);
  });

  it('passes on the archive notes (container not used) next to a good read', () => {
    const archive = buildZip([{ name: 'score.xml', data: minuet }]);
    const result = parseSheetMusic({ name: 'a.mxl', bytes: archive });
    expect(result.tunes).toHaveLength(1);
    expect(result.warnings.join(' ')).toMatch(/no META-INF\/container\.xml/);
  });

  it('reports a damaged archive with a clear message and the detected format', () => {
    const whole = fixture('minuet.mxl');
    const truncated = parseSheetMusic({ name: 'a.mxl', bytes: whole.subarray(0, 1000) });
    expect(truncated.tunes).toEqual([]);
    expect(truncated.warnings.join(' ')).toMatch(/end of the ZIP archive is missing/);
    expect(truncated.warnings.join(' ')).toMatch(/read as compressed MusicXML/);

    const corrupt = Uint8Array.from(whole);
    const score = readZipDirectory(whole, { maxArchiveBytes: 1e6, maxEntries: 10 }).find(
      (e) => e.name === 'score.xml',
    )!;
    corrupt[score.localHeaderOffset + 30 + 'score.xml'.length + 40] ^= 0xff; // inside the score's compressed data
    const bad = parseSheetMusic({ name: 'a.mxl', bytes: corrupt });
    expect(bad.tunes).toEqual([]);
    expect(bad.warnings.join(' ')).toMatch(/damaged/);
  });

  it('reports a zip bomb, an encrypted archive and a missing score rather than throwing', () => {
    const container = museScoreContainer('score.xml');
    const bomb = buildZip([
      { name: 'META-INF/container.xml', data: container },
      { name: 'score.xml', data: new Uint8Array(150_000_000), declaredSize: 5000 },
    ]);
    expect(parseSheetMusic({ name: 'bomb.mxl', bytes: bomb }).warnings.join(' ')).toMatch(
      /declares/,
    );
    const encrypted = buildZip([{ name: 'score.xml', data: '<x/>', flags: 1 }]);
    expect(parseSheetMusic({ name: 'a.mxl', bytes: encrypted }).warnings.join(' ')).toMatch(
      /encrypted/,
    );
    const empty = buildZip([{ name: 'readme.txt', data: 'hi' }]);
    expect(parseSheetMusic({ name: 'a.mxl', bytes: empty }).warnings.join(' ')).toMatch(
      /No MusicXML score/,
    );
  });

  it('says a rootfile that is not a score (not XML inside) is not MusicXML', () => {
    const archive = buildZip([{ name: 'score.xml', data: 'definitely not xml' }]);
    const result = parseSheetMusic({ name: 'a.mxl', bytes: archive });
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/not valid MusicXML/);
  });
});

describe('parseSheetMusic: files that are not sheet music', () => {
  it('rejects an empty file', () => {
    for (const name of ['a.abc', 'a.mxl', 'a.xml', '']) {
      const result = parseSheetMusic({ name, bytes: new Uint8Array(0) });
      expect(result.tunes).toEqual([]);
      expect(result.warnings.join(' ')).toMatch(/file is empty/);
    }
  });

  it('rejects binary garbage as binary, whatever the name', () => {
    const garbage = Uint8Array.from({ length: 3000 }, (_, i) => (i * 131 + 7) & 0xff);
    for (const name of ['photo.jpg', 'a.abc', 'a.mxl', 'a.xml']) {
      const result = parseSheetMusic({ name, bytes: garbage });
      expect(result.tunes, name).toEqual([]);
      expect(result.warnings.join(' '), name).toMatch(/binary data/);
    }
  });

  it('rejects a PNG and a PDF (binary or not a ZIP), without guessing', () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    expect(parseSheetMusic({ name: 'a.png', bytes: png }).tunes).toEqual([]);
    const pdf = parseSheetMusic({
      name: 'a.pdf',
      bytes: text('%PDF-1.4\n1 0 obj\n<< >>\nendobj\n'),
    });
    expect(pdf.tunes).toEqual([]);
  });

  it('uses the extension only to explain text that is neither XML nor ZIP', () => {
    const fake = parseSheetMusic({ name: 'song.mxl', bytes: text('hello there') });
    expect(fake.tunes).toEqual([]);
    expect(fake.warnings.join(' ')).toMatch(/\.mxl extension but is not a ZIP/);
    const fakeXml = parseSheetMusic({ name: 'song.xml', bytes: text('hello there') });
    expect(fakeXml.warnings.join(' ')).toMatch(/XML extension but does not contain XML/);
    // The same text with an ABC-ish or no name is just (empty) ABC.
    expect(
      parseSheetMusic({ name: 'song.txt', bytes: text('hello there') }).warnings.join(' '),
    ).toMatch(/No ABC tune/);
  });

  it('refuses a file over the size limit before decoding it', () => {
    const big = { length: MAX_SHEET_MUSIC_BYTES + 1 } as Uint8Array; // never read
    const result = parseSheetMusic({ name: 'big.abc', bytes: big });
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/too large to be sheet music/);
  });

  it('never throws, whatever it is given', () => {
    const odd = [
      null,
      undefined,
      {},
      { name: 5, bytes: 7 },
      { name: 'a', bytes: null },
      { name: 'a' },
    ];
    for (const input of odd) {
      const result = parseSheetMusic(input as never);
      expect(result.tunes).toEqual([]);
      expect(result.warnings.length).toBeGreaterThan(0);
    }
  });
});

describe('detectSheetMusicFormat', () => {
  it('judges by content first', () => {
    expect(detectSheetMusicFormat('x.abc', fixture('minuet.mxl')).format).toBe('mxl');
    expect(detectSheetMusicFormat('x.abc', text(minuet)).format).toBe('musicxml');
    expect(detectSheetMusicFormat('x.mxl', text(ABC)).format).toBe('mxl'); // name breaks the tie only for non-XML, non-ZIP text
    expect(detectSheetMusicFormat('x.txt', text(ABC)).format).toBe('abc');
    expect(detectSheetMusicFormat('x', new Uint8Array(0)).format).toBe('empty');
    expect(detectSheetMusicFormat('x', Uint8Array.of(0, 1, 2, 3)).format).toBe('binary');
  });
});
