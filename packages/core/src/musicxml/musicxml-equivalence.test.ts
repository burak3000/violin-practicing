import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAbc } from '../abc/abc-parser.js';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import { formatSpelling } from '../notation/note-spelling.js';
import { layoutScore } from '../notation/score-layout.js';
import { buildPlayAlongPlan } from '../play-along/play-along-plan.js';
import { parseMusicXml } from './musicxml-parser.js';
import { compareVoices } from './test-support/equivalence.js';

const FIXTURES = fileURLToPath(new URL('./test-fixtures/', import.meta.url));
const read = (name: string): string => readFileSync(`${FIXTURES}${name}`, 'utf8');

/** JSON with every number rounded to 1e-6, so two floating-point computations of the same thing compare equal. */
const rounded = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v,
  );

/**
 * Fixture pairs (`<name>.abc` + `<name>.musicxml`, made by
 * `scripts/musicxml-fixtures.mjs write`): the MusicXML must read as exactly the
 * same music as the ABC -- same notes, spellings, fingers, and the same score
 * elements (start, duration, written value, bar, tuplet, bar lines, key, meter,
 * tempo), slurs and bars. The writer of those files is derived from the ABC
 * parser's output, so it cannot by itself prove the MusicXML *reading* is right;
 * the hand-written test below, whose expected values are worked out by hand, does.
 */
describe('MusicXML and ABC of the same music', () => {
  const names = readdirSync(FIXTURES)
    .filter((file) => file.endsWith('.abc'))
    .map((file) => file.slice(0, -'.abc'.length));

  it('has fixture pairs to compare', () => {
    expect(names.length).toBeGreaterThanOrEqual(8);
    for (const name of names) expect(readdirSync(FIXTURES)).toContain(`${name}.musicxml`);
  });

  for (const name of names) {
    it(`reads ${name} the same from MusicXML as from ABC`, () => {
      const abc = parseAbc(read(`${name}.abc`)).tunes[0]!;
      const xmlResult = parseMusicXml(read(`${name}.musicxml`));
      const xml = xmlResult.tunes[0]!;
      expect(xml).toBeDefined();
      expect(compareVoices(abc.voices[0]!, xml.voices[0]!)).toEqual([]);
      expect(xml.title).toBe(abc.title);
      expect(xml.composer).toBe(abc.composer);
      expect(xml.meter?.display).toBe(abc.meter?.display);
      expect(xml.tempo).toEqual(abc.tempo);
      // Nothing is dropped silently: a chord reduced to its top note is the only warning an ABC file also gets.
      expect(xml.warnings.filter((w) => !/chord/.test(w))).toEqual([]);
    });

    it(`gives ${name} the same practice sequence from either format`, () => {
      const abc = parseAbc(read(`${name}.abc`)).tunes[0]!;
      const xml = parseMusicXml(read(`${name}.musicxml`)).tunes[0]!;
      const fromAbc = buildAbcPracticeSequence(abc);
      const fromXml = buildAbcPracticeSequence(xml);
      expect(fromXml.status).toBe(fromAbc.status);
      if (fromAbc.status !== 'ok' || fromXml.status !== 'ok') return;
      expect(fromXml.notes.map((n) => n.note.label)).toEqual(
        fromAbc.notes.map((n) => n.note.label),
      );
      expect(fromXml.notes.map((n) => n.finger)).toEqual(fromAbc.notes.map((n) => n.finger));
      expect(fromXml.piece.barCount).toBe(fromAbc.piece.barCount);
      expect(fromXml.piece.pickupWhole).toBeCloseTo(fromAbc.piece.pickupWhole, 9);
      expect(fromXml.piece.meter.display).toBe(fromAbc.piece.meter.display);
      expect(fromXml.piece.tempoSource).toBe(fromAbc.piece.tempoSource);
      expect(fromXml.piece.tempo).toEqual(fromAbc.piece.tempo);
    });

    it(`gives ${name} the same play-along plan and the same drawn score from either format`, () => {
      const fromAbc = buildAbcPracticeSequence(parseAbc(read(`${name}.abc`)).tunes[0]!);
      const fromXml = buildAbcPracticeSequence(parseMusicXml(read(`${name}.musicxml`)).tunes[0]!);
      if (fromAbc.status !== 'ok' || fromXml.status !== 'ok') throw new Error('not practicable');
      expect(rounded(buildPlayAlongPlan(fromXml.piece))).toBe(
        rounded(buildPlayAlongPlan(fromAbc.piece)),
      );
      for (let firstBar = 0; firstBar < fromAbc.piece.barCount; firstBar += 1) {
        const a = layoutScore(fromAbc.piece, { firstBar, widthSpaces: 55 });
        const x = layoutScore(fromXml.piece, { firstBar, widthSpaces: 55 });
        expect(x.lastBar).toBe(a.lastBar);
        expect(x.primitives.length).toBe(a.primitives.length);
      }
    });
  }
});

/**
 * `hand-written-minuet.musicxml` was typed by hand from the MusicXML specification.
 * Divisions are 12 per quarter note, so: quarter 12, eighth 6, triplet eighth 4.
 * Every number below is arithmetic on that file, not parser output.
 */
describe('hand-written minuet (worked out from the MusicXML specification)', () => {
  const result = parseMusicXml(read('hand-written-minuet.musicxml'));
  const tune = result.tunes[0]!;
  const voice = tune.voices[0]!;
  const score = voice.score;

  it('has the title, composer, key, meter and tempo of the file', () => {
    expect(result.warnings).toEqual([]);
    expect(tune.warnings).toEqual([]);
    expect(tune.title).toBe('Little minuet');
    expect(tune.composer).toBe('Anonymous');
    expect(tune.key).toBe('G');
    expect(tune.meter).toMatchObject({ numerator: 3, denominator: 4, barLengthWhole: 0.75 });
    expect(tune.tempo).toEqual({ beatLengthWhole: 0.25, bpm: 116, text: undefined });
    expect(voice.id).toBe('P1');
    expect(voice.name).toBe('Violin');
  });

  it('has the eleven notes to play, with the tied A as one note (D5 G4 A4 B4 C5 D5 B4 A4 G4 F#4 G4)', () => {
    expect(voice.notes).toEqual([74, 67, 69, 71, 72, 74, 71, 69, 67, 66, 67]);
    expect(voice.spellings.map(formatSpelling)).toEqual([
      'D5',
      'G4',
      'A4',
      'B4',
      'C5',
      'D5',
      'B4',
      'A4',
      'G4',
      'F#4',
      'G4',
    ]);
    expect(voice.fingers).toEqual([3, 3, 0, 1, 2, 3, 1, 0, 3, 2, 3]);
  });

  it('places every note: pickup quarter, then 3/4 bars of 3/4', () => {
    const notes = score.elements.filter((e) => e.type === 'note');
    const third = 1 / 12;
    expect(notes.map((n) => [n.start, n.duration, n.notated, n.bar])).toEqual([
      [0, 1 / 4, 1 / 4, 0], // D5 pickup
      [1 / 4, 1 / 4, 1 / 4, 1], // G4
      [1 / 2, 1 / 8, 1 / 8, 1], // A4
      [5 / 8, 1 / 8, 1 / 8, 1], // B4
      [3 / 4, 1 / 8, 1 / 8, 1], // C5
      [7 / 8, 1 / 8, 1 / 8, 1], // D5
      [1, 1 / 2, 1 / 2, 2], // B4 half
      [3 / 2, 1 / 2, 1 / 2, 2], // A4 quarter tied to the next bar's A4 quarter: one half-length note
      [2, third, 1 / 8, 3], // G4 triplet eighth
      [2 + third, third, 1 / 8, 3], // F#4
      [2 + 2 * third, third, 1 / 8, 3], // G4
    ]);
    const rest = score.elements.find((e) => e.type === 'rest');
    expect(rest).toMatchObject({
      start: 9 / 4,
      duration: 1 / 4,
      notated: 1 / 4,
      visible: true,
      bar: 3,
    });
  });

  it('has the bars, the pickup and the repeat signs', () => {
    expect(score.barCount).toBe(4);
    expect(score.barStartsWhole).toEqual([0, 1 / 4, 1, 7 / 4]);
    expect(score.pickupWhole).toBe(1 / 4);
    expect(score.totalWhole).toBe(5 / 2);
    expect(score.elements.filter((e) => e.type === 'bar')).toEqual([
      { type: 'bar', at: 1 / 4, style: 'repeat-start', after: 0 }, // the forward repeat opens bar 1
      { type: 'bar', at: 1, style: 'single', after: 1 },
      { type: 'bar', at: 7 / 4, style: 'single', after: 2 },
      { type: 'bar', at: 5 / 2, style: 'repeat-end', after: 3 },
    ]);
  });

  it('has the beams, the triplet group and the slur', () => {
    const notes = score.elements.filter((e) => e.type === 'note');
    expect(notes.map((n) => n.beamedToPrevious)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      true,
    ]);
    // A4 (begin) is not beamed to the previous note; B4, C5, D5 continue and end its beam.
    const triplet = notes.slice(8).map((n) => n.tuplet);
    expect(triplet.map((t) => [t?.actual, t?.normal, t?.size, t?.index])).toEqual([
      [3, 2, 3, 0],
      [3, 2, 3, 1],
      [3, 2, 3, 2],
    ]);
    expect(new Set(triplet.map((t) => t?.id)).size).toBe(1);
    expect(notes.slice(0, 8).every((n) => n.tuplet === undefined)).toBe(true);
    expect(score.slurs).toEqual([{ from: 4, to: 5 }]);
  });

  it('starts with the key, meter and tempo and puts the key signature of G major on F', () => {
    expect(score.elements.slice(0, 3).map((e) => e.type)).toEqual(['key', 'meter', 'tempo']);
    expect(score.elements[0]).toMatchObject({ fifths: 1, offsets: { F: 1, C: 0, G: 0 } });
  });
});
