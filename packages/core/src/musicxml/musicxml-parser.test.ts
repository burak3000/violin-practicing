import { describe, expect, it } from 'vitest';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import type { AbcNoteElement, AbcRestElement, AbcScoreElement } from '../abc/abc-score.js';
import { formatSpelling } from '../notation/note-spelling.js';
import { MAX_MUSICXML_TEXT_LENGTH, parseMusicXml } from './musicxml-parser.js';

/**
 * Every expected value here is worked out from the MusicXML specification and
 * from music itself (C4 = MIDI 60, a quarter note = 1/4 of a whole note, 3
 * eighths in the time of 2 are 1/12 each ...), not copied from the parser's
 * own output. The fixture-pair equivalence tests are in
 * `musicxml-equivalence.test.ts`.
 */

// --- Tiny MusicXML writer for the tests ----------------------------------------------------------

const PART_LIST =
  '<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>';

function score(measures: string, partList = PART_LIST, partId = 'P1'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">${partList}<part id="${partId}">${measures}</part></score-partwise>`;
}

function attributes(divisions = 4, fifths = 0, beats = 4, beatType = 4, extra = ''): string {
  return `<attributes><divisions>${divisions}</divisions><key><fifths>${fifths}</fifths></key><time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>${extra}</attributes>`;
}

function measure(number: number, content: string, attrs = '', measureAttrs = ''): string {
  return `<measure number="${number}"${measureAttrs ? ` ${measureAttrs}` : ''}>${attrs}${content}</measure>`;
}

interface NoteOptions {
  readonly type?: string;
  readonly dots?: number;
  readonly voice?: string;
  readonly staff?: number;
  readonly chord?: boolean;
  /** Raw XML placed after `<duration>` (ties, time-modification, beams ...). */
  readonly after?: string;
  /** Raw XML placed inside `<notations>`. */
  readonly notations?: string;
  readonly attrs?: string;
}

/** `C4`, `Bb4`, `F#5`, `Fx4` (double sharp), `Bbb3` -> a `<note>`. `duration` is in divisions. */
function note(pitch: string, duration: number, options: NoteOptions = {}): string {
  const match = /^([A-G])(bb|b|x|##|#)?(-?\d)$/.exec(pitch);
  if (!match) throw new Error(`bad pitch ${pitch}`);
  const alter = { bb: -2, b: -1, '#': 1, '##': 2, x: 2 }[match[2] ?? ''] ?? 0;
  return (
    `<note${options.attrs ? ` ${options.attrs}` : ''}>` +
    (options.chord ? '<chord/>' : '') +
    `<pitch><step>${match[1]}</step>${alter !== 0 ? `<alter>${alter}</alter>` : ''}<octave>${match[3]}</octave></pitch>` +
    `<duration>${duration}</duration>` +
    (options.after ?? '') +
    (options.voice !== undefined ? `<voice>${options.voice}</voice>` : '') +
    (options.type ? `<type>${options.type}</type>` : '') +
    '<dot/>'.repeat(options.dots ?? 0) +
    (options.staff !== undefined ? `<staff>${options.staff}</staff>` : '') +
    (options.notations ? `<notations>${options.notations}</notations>` : '') +
    '</note>'
  );
}

function rest(duration: number, options: NoteOptions & { measureRest?: boolean } = {}): string {
  return (
    `<note${options.attrs ? ` ${options.attrs}` : ''}>` +
    (options.measureRest ? '<rest measure="yes"/>' : '<rest/>') +
    `<duration>${duration}</duration>` +
    (options.after ?? '') +
    (options.voice !== undefined ? `<voice>${options.voice}</voice>` : '') +
    (options.type ? `<type>${options.type}</type>` : '') +
    '<dot/>'.repeat(options.dots ?? 0) +
    '</note>'
  );
}

function parse(xml: string) {
  const result = parseMusicXml(xml);
  expect(result.tunes).toHaveLength(1);
  const tune = result.tunes[0]!;
  return { result, tune, voice: tune.voices[0]!, score: tune.voices[0]!.score };
}

type NoteEl = AbcNoteElement;
function noteElements(elements: readonly AbcScoreElement[]): NoteEl[] {
  return elements.filter((e): e is NoteEl => e.type === 'note');
}
function restElements(elements: readonly AbcScoreElement[]): AbcRestElement[] {
  return elements.filter((e): e is AbcRestElement => e.type === 'rest');
}
function barElements(elements: readonly AbcScoreElement[]) {
  return elements.filter((e) => e.type === 'bar');
}

// --- Pitch, spelling and octaves ----------------------------------------------------------------

describe('parseMusicXml: pitch, spelling and octave', () => {
  it('maps step + alter + octave to MIDI with C4 = 60', () => {
    const { voice } = parse(
      score(
        measure(1, note('C4', 1) + note('A4', 1) + note('G3', 1) + note('C5', 1), attributes(1)),
      ),
    );
    expect(voice.notes).toEqual([60, 69, 55, 72]);
  });

  it('keeps the written spelling: B-flat is B-flat, never A-sharp', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('Bb4', 1) + note('A#4', 1) + note('F#5', 1) + note('Gb4', 1),
          attributes(1),
        ),
      ),
    );
    expect(voice.notes).toEqual([70, 70, 78, 66]);
    expect(voice.spellings.map(formatSpelling)).toEqual(['Bb4', 'A#4', 'F#5', 'Gb4']);
  });

  it('puts the octave on the letter: Cb4 is 59 and B#3 is 60', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('Cb4', 1) + note('B#3', 1) + note('Fx4', 1) + note('Bbb3', 1),
          attributes(1),
        ),
      ),
    );
    expect(voice.notes).toEqual([59, 60, 67, 57]);
    expect(voice.spellings.map(formatSpelling)).toEqual(['Cb4', 'B#3', 'F##4', 'Bbb3']);
  });

  it('rounds a quarter-tone alter to the nearest semitone and says so', () => {
    const xml = score(
      measure(
        1,
        '<note><pitch><step>E</step><alter>-0.5</alter><octave>4</octave></pitch><duration>1</duration></note>' +
          '<note><pitch><step>F</step><alter>1.5</alter><octave>4</octave></pitch><duration>1</duration></note>',
        attributes(1),
      ),
    );
    const { voice, tune } = parse(xml);
    // Math.round(-0.5) is -0; both are the plain semitone sign the parser picks.
    expect(voice.notes[0]).toBe(64);
    expect(voice.notes[1]).toBe(67);
    expect(tune.warnings.join(' ')).toMatch(/microtonal|quarter/i);
  });

  it('reads a finger number 0-4 from <technical><fingering> and ignores anything else', () => {
    const fingering = (text: string) => `<technical><fingering>${text}</fingering></technical>`;
    const { voice } = parse(
      score(
        measure(
          1,
          note('G3', 1, { notations: fingering('0') }) +
            note('A3', 1, { notations: fingering('1') }) +
            note('B3', 1, { notations: fingering('4') }) +
            note('C4', 1, { notations: fingering('5') }) +
            note('D4', 1, { notations: fingering('2-3') }) +
            note('E4', 1),
          attributes(1, 0, 6, 4),
        ),
      ),
    );
    expect(voice.fingers).toEqual([0, 1, 4, undefined, undefined, undefined]);
  });
});

// --- Time ------------------------------------------------------------------------------------------

describe('parseMusicXml: durations in whole notes', () => {
  it('turns <duration> / (4 x divisions) into whole notes', () => {
    // divisions 2: quarter = 2, half = 4, eighth = 1, dotted quarter = 3.
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4, { type: 'half' }) +
            note('D4', 3, { type: 'quarter', dots: 1 }) +
            note('E4', 1, { type: 'eighth' }),
          attributes(2),
        ),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes.map((n) => n.start)).toEqual([0, 0.5, 0.875]);
    expect(notes.map((n) => n.duration)).toEqual([0.5, 0.375, 0.125]);
    expect(notes.map((n) => n.notated)).toEqual([0.5, 0.375, 0.125]);
    expect(s.totalWhole).toBe(1);
    expect(s.barStartsWhole).toEqual([0]);
  });

  it('follows a <divisions> change between measures', () => {
    const { score: s } = parse(
      score(
        measure(1, note('C4', 2) + note('D4', 2) + note('E4', 4), attributes(2)) + // quarter, quarter, half
          measure(
            2,
            note('F4', 8) + note('G4', 8),
            '<attributes><divisions>8</divisions></attributes>', // quarter = 8
          ),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes.map((n) => n.start)).toEqual([0, 0.25, 0.5, 1, 1.25]);
    expect(notes.map((n) => n.duration)).toEqual([0.25, 0.25, 0.5, 0.25, 0.25]);
    expect(s.barStartsWhole).toEqual([0, 1]);
    expect(s.totalWhole).toBe(1.5);
  });

  it('follows a <divisions> change in the middle of a measure', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 2) + // quarter at 2 divisions
            '<attributes><divisions>8</divisions></attributes>' +
            note('D4', 8) + // quarter at 8 divisions
            note('E4', 4), // eighth
          attributes(2),
        ),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes.map((n) => n.start)).toEqual([0, 0.25, 0.5]);
    expect(notes.map((n) => n.duration)).toEqual([0.25, 0.25, 0.125]);
  });

  it('assumes one division per quarter, with a warning, when <divisions> is missing', () => {
    const { score: s, tune } = parse(
      score(
        measure(
          1,
          note('C4', 1) + note('D4', 1),
          '<attributes><key><fifths>0</fifths></key></attributes>',
        ),
      ),
    );
    expect(noteElements(s.elements).map((n) => n.duration)).toEqual([0.25, 0.25]);
    expect(tune.warnings.join(' ')).toMatch(/divisions/);
  });

  it('skips a note with no usable length and a zero-length one, with warnings', () => {
    const { voice, tune } = parse(
      score(
        measure(
          1,
          note('C4', 4) +
            '<note><pitch><step>D</step><octave>4</octave></pitch></note>' +
            note('E4', 0) +
            note('F4', 4),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([60, 65]);
    expect(tune.warnings.join(' ')).toMatch(/no usable duration/);
    expect(tune.warnings.join(' ')).toMatch(/no length/);
  });
});

describe('parseMusicXml: chords', () => {
  it('keeps the top note of a chord, whatever order the members come in, with its finger', () => {
    const fingering = (n: number) => `<technical><fingering>${n}</fingering></technical>`;
    const {
      voice,
      score: s,
      tune,
    } = parse(
      score(
        measure(
          1,
          note('C4', 4, { notations: fingering(1) }) +
            note('G4', 4, { chord: true, notations: fingering(3) }) +
            note('E4', 4, { chord: true, notations: fingering(2) }) +
            note('D5', 4, { notations: fingering(1) }) +
            note('B4', 4, { chord: true }) +
            note('F4', 8),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([67, 74, 65]);
    expect(voice.fingers).toEqual([3, 1, undefined]);
    expect(noteElements(s.elements).map((n) => n.start)).toEqual([0, 0.25, 0.5]);
    expect(tune.warnings.join(' ')).toMatch(/2 chords/);
  });
});

describe('parseMusicXml: ties', () => {
  it('merges tied notes across a bar line into one practice note', () => {
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('C4', 8) + note('D4', 4) + note('E4', 4, { after: '<tie type="start"/>' }),
          attributes(4),
        ) + measure(2, note('E4', 8, { after: '<tie type="stop"/>' }) + note('F4', 8)),
      ),
    );
    expect(voice.notes).toEqual([60, 62, 64, 65]);
    const notes = noteElements(s.elements);
    // E4: starts at 3/4, 1/4 in bar 1 + 1/2 in bar 2.
    expect(notes[2]).toMatchObject({
      noteIndex: 2,
      start: 0.75,
      duration: 0.75,
      notated: 0.75,
      bar: 0,
    });
    expect(notes[3]).toMatchObject({ noteIndex: 3, start: 1.5, bar: 1 });
    expect(barElements(s.elements)).toEqual([{ type: 'bar', at: 1, style: 'single', after: 0 }]);
    expect(s.barStartsWhole).toEqual([0, 1]);
    expect(s.totalWhole).toBe(2);
  });

  it('merges a chain of ties, and reads <tied> when a file has no <tie>', () => {
    const tied = (type: string) => `<tied type="${type}"/>`;
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('A4', 4, { notations: tied('start') }) +
            note('A4', 4, { notations: tied('stop') + tied('start') }) +
            note('A4', 4, { notations: tied('stop') }) +
            note('B4', 4),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([69, 71]);
    expect(noteElements(s.elements)[0]).toMatchObject({ start: 0, duration: 0.75 });
  });

  it('does not merge notes without a tie, even when they have the same pitch', () => {
    const { voice } = parse(
      score(measure(1, note('A4', 4) + note('A4', 4) + note('A4', 8), attributes(4))),
    );
    expect(voice.notes).toEqual([69, 69, 69]);
  });

  it('keeps both notes of a tie between different pitches and warns', () => {
    const { voice, tune } = parse(
      score(
        measure(
          1,
          note('A4', 8, { after: '<tie type="start"/>' }) +
            note('B4', 8, { after: '<tie type="stop"/>' }),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([69, 71]);
    expect(tune.warnings.join(' ')).toMatch(/tie joins two different pitches/);
  });

  it('merges a tie in spite of an enharmonic respelling (same sounding pitch)', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('G#4', 8, { after: '<tie type="start"/>' }) +
            note('Ab4', 8, { after: '<tie type="stop"/>' }),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([68]);
  });

  it('ties a chord through its top note', () => {
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('E4', 8, { after: '<tie type="start"/>' }) +
            note('A4', 8, { chord: true, after: '<tie type="start"/>' }) +
            note('E4', 8, { after: '<tie type="stop"/>' }) +
            note('A4', 8, { chord: true, after: '<tie type="stop"/>' }),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([69]);
    expect(noteElements(s.elements)[0]!.duration).toBe(1);
  });
});

describe('parseMusicXml: backup, forward and voices', () => {
  it('uses <backup> to put a second voice on the same time without disturbing the first', () => {
    const {
      voice,
      score: s,
      tune,
    } = parse(
      score(
        measure(
          1,
          note('C5', 4, { voice: '1' }) +
            note('D5', 4, { voice: '1' }) +
            note('E5', 4, { voice: '1' }) +
            note('F5', 4, { voice: '1' }) +
            '<backup><duration>16</duration></backup>' +
            note('C4', 16, { voice: '2' }),
          attributes(4),
        ) + measure(2, note('G4', 16, { voice: '1' })),
      ),
    );
    expect(voice.notes).toEqual([72, 74, 76, 77, 67]);
    expect(noteElements(s.elements).map((n) => n.start)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(s.totalWhole).toBe(2);
    expect(tune.warnings.join(' ')).toMatch(/more than one staff or voice/);
  });

  it('practices the first voice that has notes in the file, whatever its number', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('C4', 16, { voice: '2' }) +
            '<backup><duration>16</duration></backup>' +
            note('C5', 16, { voice: '1' }),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([60]);
  });

  it('practices the lowest-numbered staff that has notes', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('C5', 16, { staff: 1, voice: '1' }) +
            '<backup><duration>16</duration></backup>' +
            note('C3', 16, { staff: 2, voice: '5' }),
          attributes(4, 0, 4, 4, '<staves>2</staves>'),
        ),
      ),
    );
    expect(voice.notes).toEqual([72]);
  });

  it('turns time the voice does not fill (<forward>, a skipped measure, a short voice) into invisible rests', () => {
    const {
      score: s,
      voice,
      tune,
    } = parse(
      score(
        measure(
          1,
          note('C4', 4) + '<forward><duration>4</duration></forward>' + note('E4', 8),
          attributes(4),
        ) +
          measure(2, note('G4', 4, { voice: '2' }) + '<backup><duration>4</duration></backup>') + // voice 1 skips this bar
          measure(3, note('C5', 8)), // and plays half a bar
      ),
    );
    expect(voice.notes).toEqual([60, 64, 72]);
    const rests = restElements(s.elements);
    expect(rests.map((r) => [r.start, r.duration, r.visible])).toEqual([
      [0.25, 0.25, false], // the <forward>
      [1, 0.25, false], // bar 2: voice 1 is silent for as long as voice 2's quarter note lasts
    ]);
    expect(tune.warnings.join(' ')).toMatch(/not filled/);
  });
});

// --- Tuplets -------------------------------------------------------------------------------------

describe('parseMusicXml: tuplets', () => {
  const triplet =
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
  const tupletMark = (type: string) => `<tuplet type="${type}" number="1"/>`;

  it('reads a marked triplet: sounding 1/12, written 1/8, one group of three', () => {
    // divisions 6 -> a quarter is 6 ticks and a triplet eighth is 2.
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 2, { type: 'eighth', after: triplet, notations: tupletMark('start') }) +
            note('D4', 2, { type: 'eighth', after: triplet }) +
            note('E4', 2, { type: 'eighth', after: triplet, notations: tupletMark('stop') }) +
            note('F4', 6, { type: 'quarter' }) +
            note('G4', 6, { type: 'quarter' }) +
            note('A4', 6, { type: 'quarter' }),
          attributes(6),
        ),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes).toHaveLength(6);
    for (const n of notes.slice(0, 3)) {
      expect(n.duration).toBeCloseTo(1 / 12, 12);
      expect(n.notated).toBe(0.125);
    }
    expect(notes.slice(0, 3).map((n) => n.tuplet)).toEqual([
      { id: notes[0]!.tuplet!.id, actual: 3, normal: 2, size: 3, index: 0 },
      { id: notes[0]!.tuplet!.id, actual: 3, normal: 2, size: 3, index: 1 },
      { id: notes[0]!.tuplet!.id, actual: 3, normal: 2, size: 3, index: 2 },
    ]);
    expect(notes[3]!.tuplet).toBeUndefined();
    expect(notes[3]!.start).toBeCloseTo(0.25, 12);
    expect(notes[5]!.start + notes[5]!.duration).toBeCloseTo(1, 12);
    expect(s.barCount).toBe(1);
  });

  it('groups two back-to-back triplets that have no <tuplet> marks by their time-modification', () => {
    const t = (pitch: string) => note(pitch, 2, { after: triplet }); // no <type>
    const { score: s } = parse(
      score(
        measure(
          1,
          t('C4') + t('D4') + t('E4') + t('F4') + t('G4') + t('A4') + note('B4', 12),
          attributes(6),
        ),
      ),
    );
    const notes = noteElements(s.elements);
    const ids = notes.map((n) => n.tuplet?.id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[1]).toBe(ids[2]);
    expect(ids[3]).toBe(ids[4]);
    expect(ids[4]).toBe(ids[5]);
    expect(ids[2]).not.toBe(ids[3]);
    expect(notes.map((n) => n.tuplet?.size)).toEqual([3, 3, 3, 3, 3, 3, undefined]);
    expect(notes.map((n) => n.tuplet?.index)).toEqual([0, 1, 2, 0, 1, 2, undefined]);
    // The written value is worked out from the duration when <type> is absent: 1/12 * 3/2 = 1/8.
    expect(notes[0]!.notated).toBeCloseTo(0.125, 12);
  });

  it('counts a rest inside a triplet as a member of the group', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          rest(2, { type: 'eighth', after: triplet }) +
            note('D4', 2, { type: 'eighth', after: triplet }) +
            note('E4', 2, { type: 'eighth', after: triplet }) +
            note('F4', 12),
          attributes(6),
        ),
      ),
    );
    const rests = restElements(s.elements);
    expect(rests[0]!.tuplet).toMatchObject({ actual: 3, normal: 2, size: 3, index: 0 });
    expect(noteElements(s.elements)[0]!.tuplet).toMatchObject({ size: 3, index: 1 });
    expect(rests[0]!.duration).toBeCloseTo(1 / 12, 12);
  });

  it('reads a quintuplet of sixteenths (5 in the time of 4)', () => {
    const quintuplet =
      '<time-modification><actual-notes>5</actual-notes><normal-notes>4</normal-notes></time-modification>';
    const q = (pitch: string) => note(pitch, 1, { type: '16th', after: quintuplet });
    const { score: s } = parse(
      score(
        measure(1, q('C4') + q('D4') + q('E4') + q('F4') + q('G4') + note('A4', 15), attributes(5)),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes[0]!.duration).toBeCloseTo(1 / 20, 12); // a sixteenth is 1/16; 4/5 of it
    expect(notes[0]!.notated).toBeCloseTo(1 / 16, 12);
    expect(notes[0]!.tuplet).toMatchObject({ actual: 5, normal: 4, size: 5, index: 0 });
    expect(notes[5]!.start).toBeCloseTo(0.25, 12);
  });

  it('ends an unmarked group at the end of the measure', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 6) +
            note('D4', 6) +
            note('E4', 6) +
            note('F4', 2, { type: 'eighth', after: triplet }) +
            note('G4', 2, { type: 'eighth', after: triplet }),
          attributes(6, 0, 4, 4),
        ) +
          measure(
            2,
            note('A4', 2, { type: 'eighth', after: triplet }) +
              note('B4', 2, { type: 'eighth', after: triplet }) +
              note('C5', 2, { type: 'eighth', after: triplet }) +
              note('D5', 18),
          ),
      ),
    );
    const notes = noteElements(s.elements);
    expect(notes[3]!.tuplet!.id).toBe(notes[4]!.tuplet!.id);
    expect(notes[5]!.tuplet!.id).not.toBe(notes[4]!.tuplet!.id);
    expect(notes[5]!.tuplet!.index).toBe(0);
  });
});

// --- Pickup, bars, repeats ------------------------------------------------------------------------

describe('parseMusicXml: pickup measures and bar lines', () => {
  it('treats a short first measure marked implicit as a pickup', () => {
    const { score: s } = parse(
      score(
        measure(0, note('D5', 4), attributes(4), 'implicit="yes"') +
          measure(1, note('G4', 16)) +
          measure(2, note('G4', 16)),
      ),
    );
    expect(s.pickupWhole).toBe(0.25);
    expect(s.barStartsWhole).toEqual([0, 0.25, 1.25]);
    expect(s.barCount).toBe(3);
    expect(noteElements(s.elements).map((n) => n.bar)).toEqual([0, 1, 2]);
  });

  it('treats a short first measure as a pickup even without the implicit attribute', () => {
    const { score: s } = parse(
      score(measure(1, note('D5', 8), attributes(4)) + measure(2, note('G4', 16))),
    );
    expect(s.pickupWhole).toBe(0.5);
  });

  it('has no pickup when the first measure is full, and a short last measure is not one', () => {
    const { score: s } = parse(
      score(measure(1, note('D5', 16), attributes(4)) + measure(2, note('G4', 4))),
    );
    expect(s.pickupWhole).toBe(0);
    expect(s.barCount).toBe(2);
    expect(s.totalWhole).toBe(1.25);
  });

  it('reads repeat signs as bar styles (not expanded) and ignores endings', () => {
    const left =
      '<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>';
    const rightRepeat = (ending: string) =>
      `<barline location="right"><bar-style>light-heavy</bar-style>${ending}<repeat direction="backward"/></barline>`;
    const { score: s, voice } = parse(
      score(
        measure(1, left + note('C4', 16), attributes(4)) +
          measure(2, note('D4', 16)) +
          measure(
            3,
            '<barline location="left"><ending number="1" type="start"/></barline>' +
              note('E4', 16) +
              rightRepeat('<ending number="1" type="stop"/>'),
          ) +
          measure(
            4,
            '<barline location="left"><ending number="2" type="start"/></barline>' +
              note('F4', 16) +
              '<barline location="right"><bar-style>light-heavy</bar-style><ending number="2" type="discontinue"/></barline>',
          ),
      ),
    );
    expect(voice.notes).toEqual([60, 62, 64, 65]); // played once, as written
    expect(barElements(s.elements)).toEqual([
      { type: 'bar', at: 0, style: 'repeat-start', after: -1 },
      { type: 'bar', at: 1, style: 'single', after: 0 },
      { type: 'bar', at: 2, style: 'single', after: 1 },
      { type: 'bar', at: 3, style: 'repeat-end', after: 2 },
      { type: 'bar', at: 4, style: 'final', after: 3 },
    ]);
  });

  it('merges a repeat-end and a repeat-start into one repeat-both bar line', () => {
    const { score: s } = parse(
      score(
        measure(1, note('C4', 16), attributes(4)) +
          measure(
            2,
            note('D4', 16) +
              '<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>',
          ) +
          measure(
            3,
            '<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>' +
              note('E4', 16),
          ),
      ),
    );
    expect(barElements(s.elements)).toEqual([
      { type: 'bar', at: 1, style: 'single', after: 0 },
      { type: 'bar', at: 2, style: 'repeat-both', after: 1 },
    ]);
  });

  it('reads double and final bar lines, and puts no closing bar element on a last measure with no barline', () => {
    const right = (style: string) =>
      `<barline location="right"><bar-style>${style}</bar-style></barline>`;
    const base = (last: string) =>
      score(
        measure(1, note('C4', 16) + right('light-light'), attributes(4)) +
          measure(2, note('D4', 16) + right('dashed')) +
          measure(3, note('E4', 16) + last),
      );
    const withFinal = parse(base(right('light-heavy'))).score;
    expect(barElements(withFinal.elements).map((b) => b.style)).toEqual([
      'double',
      'single',
      'final',
    ]);
    expect(withFinal.barCount).toBe(3);

    const noBarline = parse(base('')).score;
    expect(barElements(noBarline.elements).map((b) => b.style)).toEqual(['double', 'single']);
    expect(noBarline.barCount).toBe(3);
    expect(noBarline.totalWhole).toBe(3);
  });

  it('ignores a bar line in the middle of a measure, with a warning', () => {
    const { score: s, tune } = parse(
      score(
        measure(
          1,
          note('C4', 8) +
            '<barline location="middle"><bar-style>dashed</bar-style></barline>' +
            note('D4', 8),
          attributes(4),
        ),
      ),
    );
    expect(s.barCount).toBe(1);
    expect(tune.warnings.join(' ')).toMatch(/middle of a measure/);
  });
});

// --- Rests -------------------------------------------------------------------------------------------

describe('parseMusicXml: rests', () => {
  it('keeps a whole-measure rest as a visible rest the length of the bar', () => {
    const { score: s, voice } = parse(
      score(
        measure(1, rest(16, { measureRest: true }), attributes(4)) +
          measure(2, rest(12, { measureRest: true }), attributes(4, 0, 3, 4)) +
          measure(3, note('C4', 12)),
      ),
    );
    expect(voice.notes).toEqual([60]);
    const rests = restElements(s.elements);
    expect(rests).toHaveLength(2);
    expect(rests[0]).toMatchObject({ start: 0, duration: 1, notated: 1, visible: true, bar: 0 });
    expect(rests[1]).toMatchObject({
      start: 1,
      duration: 0.75,
      notated: 0.75,
      visible: true,
      bar: 1,
    });
    expect(noteElements(s.elements)[0]).toMatchObject({ start: 1.75, bar: 2 });
    expect(s.barStartsWhole).toEqual([0, 1, 1.75]);
    expect(s.elements.some((e) => e.type === 'meter' && e.at === 1)).toBe(true);
  });

  it('gives a measure rest with no <duration> the length of the bar', () => {
    const { score: s } = parse(
      score(
        measure(1, '<note><rest measure="yes"/></note>', attributes(4, 0, 3, 4)) +
          measure(2, note('C4', 12)),
      ),
    );
    expect(restElements(s.elements)[0]).toMatchObject({ start: 0, duration: 0.75 });
  });

  it('draws a rest with print-object="no" as invisible, but keeps its time', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4) + rest(4, { attrs: 'print-object="no"' }) + note('D4', 8),
          attributes(4),
        ),
      ),
    );
    expect(restElements(s.elements)[0]).toMatchObject({
      start: 0.25,
      duration: 0.25,
      visible: false,
    });
    expect(noteElements(s.elements)[1]!.start).toBe(0.5);
  });

  it('keeps dotted rests: the written value is type plus dots', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          rest(6, { type: 'quarter', dots: 1 }) + note('C4', 2, { type: 'eighth' }) + note('D4', 8),
          attributes(4),
        ),
      ),
    );
    expect(restElements(s.elements)[0]).toMatchObject({ duration: 0.375, notated: 0.375 });
  });

  it('gives a part of only rests an empty voice, which cannot be practiced', () => {
    const result = parseMusicXml(
      score(
        measure(1, rest(16, { measureRest: true }), attributes(4)) +
          measure(2, rest(16, { measureRest: true })),
      ),
    );
    const tune = result.tunes[0]!;
    expect(tune.voices[0]!.notes).toEqual([]);
    expect(tune.voices[0]!.score.barCount).toBe(0);
    expect(tune.warnings.join(' ')).toMatch(/no notes/);
    expect(buildAbcPracticeSequence(tune).status).toBe('empty');
  });
});

// --- Grace, cue, unpitched --------------------------------------------------------------------------------

describe('parseMusicXml: notes that are not practiced', () => {
  it('skips grace notes, which take no time, and says so', () => {
    const grace =
      '<note><grace slash="yes"/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice><type>eighth</type></note>';
    const {
      voice,
      score: s,
      tune,
    } = parse(
      score(measure(1, grace + note('C5', 8) + grace + grace + note('B4', 8), attributes(4))),
    );
    expect(voice.notes).toEqual([72, 71]);
    expect(noteElements(s.elements).map((n) => n.start)).toEqual([0, 0.5]);
    expect(s.totalWhole).toBe(1);
    expect(tune.warnings.join(' ')).toMatch(/3 grace notes skipped/);
  });

  it('treats cue notes and unpitched notes as silence that keeps its time', () => {
    const {
      voice,
      score: s,
      tune,
    } = parse(
      score(
        measure(
          1,
          '<note><cue/><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration></note>' +
            '<note><unpitched><display-step>E</display-step><display-octave>4</display-octave></unpitched><duration>4</duration></note>' +
            note('G4', 8),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([67]);
    expect(restElements(s.elements).map((r) => [r.start, r.duration, r.visible])).toEqual([
      [0, 0.25, false],
      [0.25, 0.25, false],
    ]);
    expect(tune.warnings.join(' ')).toMatch(/cue note/);
    expect(tune.warnings.join(' ')).toMatch(/unpitched/);
  });

  it('treats a pitch that cannot be read as silence', () => {
    const { voice, tune } = parse(
      score(
        measure(
          1,
          '<note><pitch><step>H</step><octave>4</octave></pitch><duration>4</duration></note>' +
            '<note><pitch><step>C</step><alter>3</alter><octave>4</octave></pitch><duration>4</duration></note>' +
            note('G4', 8),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([67]);
    expect(tune.warnings.join(' ')).toMatch(/could not be read/);
  });
});

// --- Transposing parts ----------------------------------------------------------------------------------------

describe('parseMusicXml: transposing instruments', () => {
  const clarinetInBb = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>';

  it('converts a B-flat clarinet part to sounding pitch, spelled by the interval, and shifts the key', () => {
    // Written in D major (2 sharps): sounds in C major.
    const {
      voice,
      score: s,
      tune,
    } = parse(
      score(
        measure(
          1,
          note('D5', 4) + note('F#5', 4) + note('A5', 4) + note('C#5', 4),
          attributes(4, 2, 4, 4, clarinetInBb),
        ),
      ),
    );
    expect(voice.notes).toEqual([72, 76, 79, 71]);
    expect(voice.spellings.map(formatSpelling)).toEqual(['C5', 'E5', 'G5', 'B4']);
    const key = s.elements.find((e) => e.type === 'key');
    expect(key).toMatchObject({ at: 0, fifths: 0 });
    expect(tune.key).toBe('C'); // the sounding key
    expect(tune.warnings.join(' ')).toMatch(/transposing instrument/);
  });

  it('spells a transposed note by the interval: F sounds E-flat, A-flat sounds G-flat', () => {
    // Written C major, sounding B-flat major (2 flats): written E4 sounds D4, written B4 sounds A4, written F4 sounds Eb4.
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('E4', 4) + note('B4', 4) + note('F4', 4) + note('Ab4', 4),
          attributes(4, 0, 4, 4, clarinetInBb),
        ),
      ),
    );
    expect(voice.spellings.map(formatSpelling)).toEqual(['D4', 'A4', 'Eb4', 'Gb4']);
    expect(voice.notes).toEqual([62, 69, 63, 66]);
    expect(s.elements.find((e) => e.type === 'key')).toMatchObject({ fifths: -2 });
  });

  it('handles an E-flat alto saxophone (down a major sixth) with a key change to flats', () => {
    const alto = '<transpose><diatonic>-5</diatonic><chromatic>-9</chromatic></transpose>';
    const { voice, score: s } = parse(
      score(measure(1, note('C5', 16), attributes(4, 0, 4, 4, alto))),
    );
    expect(voice.spellings.map(formatSpelling)).toEqual(['Eb4']);
    expect(voice.notes).toEqual([63]);
    expect(s.elements.find((e) => e.type === 'key')).toMatchObject({ fifths: -3 });
  });

  it('applies <octave-change> (a guitar sounds an octave below its written pitch)', () => {
    const guitar =
      '<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>';
    const { voice, score: s } = parse(
      score(measure(1, note('E4', 8) + note('Bb4', 8), attributes(4, -2, 4, 4, guitar))),
    );
    expect(voice.notes).toEqual([52, 58]);
    expect(voice.spellings.map(formatSpelling)).toEqual(['E3', 'Bb3']);
    expect(s.elements.find((e) => e.type === 'key')).toMatchObject({ fifths: -2 });
  });

  it('uses a chromatic-only <transpose> (no <diatonic>) with a usual spelling', () => {
    const { voice } = parse(
      score(
        measure(
          1,
          note('D4', 8) + note('E4', 8),
          attributes(4, 0, 4, 4, '<transpose><chromatic>-2</chromatic></transpose>'),
        ),
      ),
    );
    expect(voice.notes).toEqual([60, 62]);
    expect(voice.spellings.map(formatSpelling)).toEqual(['C4', 'D4']);
  });

  it('leaves an ordinary part alone: no warning, same pitches', () => {
    const { tune, voice } = parse(
      score(
        measure(
          1,
          note('D5', 16),
          attributes(
            4,
            0,
            4,
            4,
            '<transpose><diatonic>0</diatonic><chromatic>0</chromatic></transpose>',
          ),
        ),
      ),
    );
    expect(voice.notes).toEqual([74]);
    expect(tune.warnings.join(' ')).not.toMatch(/transposing/);
  });
});

describe('parseMusicXml: changes of transposition and per-staff attributes', () => {
  it('re-emits the key and converts later notes when a transposition starts mid-piece', () => {
    const { voice, score: s } = parse(
      score(
        measure(1, note('E4', 16), attributes(4)) +
          measure(
            2,
            note('E4', 16),
            '<attributes><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>',
          ),
      ),
    );
    expect(voice.notes).toEqual([64, 62]); // E4, then the same written note sounding a tone lower
    const keys = s.elements.filter((e) => e.type === 'key');
    expect(keys.map((k) => [k.at, k.fifths])).toEqual([
      [0, 0],
      [1, -2],
    ]);
  });

  it('ignores a key and a time signature written for another staff', () => {
    const { score: s, tune } = parse(
      score(
        measure(
          1,
          note('C4', 16, { staff: 1 }),
          '<attributes><divisions>4</divisions><key number="1"><fifths>1</fifths></key><key number="2"><fifths>-3</fifths></key><staves>2</staves></attributes>',
        ),
      ),
    );
    expect(tune.key).toBe('G');
    expect(s.elements.filter((e) => e.type === 'key')).toHaveLength(1);
  });
});

describe('parseMusicXml: size and speed', () => {
  it('reads a long piece (24,000 notes in 3,000 measures) quickly', () => {
    const eighths = [...Array(8).keys()]
      .map((i) => note(i % 2 ? 'E5' : 'D5', 2, { type: 'eighth' }))
      .join('');
    const bars: string[] = [];
    for (let n = 1; n <= 3000; n += 1) bars.push(measure(n, eighths, n === 1 ? attributes(4) : ''));
    const xml = score(bars.join(''));
    const started = Date.now();
    const { voice, score: s } = parse(xml);
    expect(voice.notes).toHaveLength(24_000);
    expect(s.barCount).toBe(3000);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

// --- Key, meter, tempo ----------------------------------------------------------------------------------------

describe('parseMusicXml: key, meter and tempo', () => {
  it('starts every voice with its key, meter and tempo at position 0, in that order', () => {
    const { score: s, tune } = parse(
      score(
        measure(
          1,
          '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>96</per-minute></metronome></direction-type></direction>' +
            note('C4', 16),
          attributes(4, 2, 3, 4),
        ),
      ),
    );
    expect(s.elements.slice(0, 3).map((e) => e.type)).toEqual(['key', 'meter', 'tempo']);
    expect(s.elements[0]).toMatchObject({ at: 0, fifths: 2 });
    expect(tune.meter?.display).toBe('3/4');
    expect(tune.tempo).toEqual({ beatLengthWhole: 0.25, bpm: 96, text: undefined });
    expect(tune.key).toBe('D');
    // The key signature's per-letter offsets: D major has F# and C#.
    expect(s.elements[0]).toMatchObject({ offsets: { F: 1, C: 1, G: 0 } });
  });

  it('describes keys and modes', () => {
    const keyOf = (fifths: number, mode?: string) =>
      parse(
        score(
          measure(
            1,
            note('C4', 16),
            `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths>${mode ? `<mode>${mode}</mode>` : ''}</key></attributes>`,
          ),
        ),
      ).tune.key;
    expect(keyOf(0)).toBe('C');
    expect(keyOf(1)).toBe('G');
    expect(keyOf(-1)).toBe('F');
    expect(keyOf(-2)).toBe('Bb');
    expect(keyOf(6)).toBe('F#');
    expect(keyOf(-3, 'minor')).toBe('Cm');
    expect(keyOf(0, 'minor')).toBe('Am');
    expect(keyOf(1, 'dorian')).toBe('A dorian');
    expect(keyOf(-1, 'major')).toBe('F');
  });

  it('has the C-major key and no key text when the file gives no key', () => {
    const { tune, score: s } = parse(
      score(measure(1, note('C4', 16), '<attributes><divisions>4</divisions></attributes>')),
    );
    expect(tune.key).toBe('');
    expect(s.elements[0]).toMatchObject({ type: 'key', at: 0, fifths: 0 });
  });

  it('reads a non-standard key signature note by note', () => {
    const { score: s, tune } = parse(
      score(
        measure(
          1,
          note('C4', 16),
          '<attributes><divisions>4</divisions><key><key-step>F</key-step><key-alter>1</key-alter><key-step>B</key-step><key-alter>-1</key-alter></key></attributes>',
        ),
      ),
    );
    expect(s.elements[0]).toMatchObject({
      type: 'key',
      fifths: undefined,
      offsets: { F: 1, B: -1, C: 0 },
    });
    expect(tune.warnings.join(' ')).toMatch(/non-standard key/);
  });

  it('reads time signatures: simple, compound, common, cut, additive', () => {
    const meterOf = (beats: string, beatType: string, symbol = '') =>
      parse(
        score(
          measure(
            1,
            note('C4', 1),
            `<attributes><divisions>4</divisions><time${symbol ? ` symbol="${symbol}"` : ''}><beats>${beats}</beats><beat-type>${beatType}</beat-type></time></attributes>`,
          ),
        ),
      ).tune.meter!;
    expect(meterOf('3', '4')).toMatchObject({
      numerator: 3,
      denominator: 4,
      beatLengthWhole: 0.25,
      beatsPerBar: 3,
    });
    expect(meterOf('6', '8')).toMatchObject({
      barLengthWhole: 0.75,
      beatLengthWhole: 0.375,
      beatsPerBar: 2,
    });
    expect(meterOf('4', '4', 'common')).toMatchObject({ display: 'C', symbol: 'common' });
    expect(meterOf('2', '2', 'cut')).toMatchObject({ display: 'C|', symbol: 'cut' });
    expect(meterOf('3', '4', 'common')).toMatchObject({ display: '3/4', symbol: undefined });
    expect(meterOf('3+2', '8')).toMatchObject({ numerator: 5, denominator: 8 });
  });

  it('uses the first part of a composite time signature, or sums equal beat types', () => {
    const xml = (pairs: string) =>
      parse(
        score(
          measure(
            1,
            note('C4', 1),
            `<attributes><divisions>4</divisions><time>${pairs}</time></attributes>`,
          ),
        ),
      );
    expect(
      xml('<beats>3</beats><beat-type>8</beat-type><beats>2</beats><beat-type>8</beat-type>').tune
        .meter,
    ).toMatchObject({ numerator: 5, denominator: 8 });
    const mixed = xml(
      '<beats>3</beats><beat-type>4</beat-type><beats>2</beats><beat-type>8</beat-type>',
    );
    expect(mixed.tune.meter).toMatchObject({ numerator: 3, denominator: 4 });
    expect(mixed.tune.warnings.join(' ')).toMatch(/composite/);
  });

  it('ignores an unusable time signature, with a warning, and assumes none', () => {
    const { tune, score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4),
          '<attributes><divisions>4</divisions><time><beats>x</beats><beat-type>4</beat-type></time></attributes>',
        ),
      ),
    );
    expect(tune.meter).toBeUndefined();
    expect(s.elements.some((e) => e.type === 'meter')).toBe(false);
    expect(tune.warnings.join(' ')).toMatch(/time signature/);
  });

  it('reads tempo from <metronome> (beat unit, dots, per-minute) and a words label', () => {
    const tempoOf = (direction: string) =>
      parse(score(measure(1, direction + note('C4', 4), attributes(4, 0, 6, 8)))).tune.tempo;
    expect(
      tempoOf(
        '<direction><direction-type><words>Allegro</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type><sound tempo="90"/></direction>',
      ),
    ).toEqual({ beatLengthWhole: 0.375, bpm: 60, text: 'Allegro' });
    expect(
      tempoOf(
        '<direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>50</per-minute></metronome></direction-type></direction>',
      ),
    ).toEqual({ beatLengthWhole: 0.5, bpm: 50, text: undefined });
  });

  it('falls back to <sound tempo> (quarter notes per minute), and ignores nonsense tempos', () => {
    const tempoOf = (inner: string) =>
      parse(score(measure(1, inner + note('C4', 16), attributes(4)))).tune.tempo;
    expect(tempoOf('<direction><sound tempo="132"/></direction>')).toEqual({
      beatLengthWhole: 0.25,
      bpm: 132,
      text: undefined,
    });
    expect(tempoOf('<sound tempo="72.5"/>')).toMatchObject({ bpm: 72.5 });
    expect(tempoOf('<direction><sound tempo="0"/></direction>')).toBeUndefined();
    expect(tempoOf('<direction><sound tempo="99999"/></direction>')).toBeUndefined();
    expect(
      tempoOf(
        '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>120-132</per-minute></metronome></direction-type><sound tempo="126"/></direction>',
      ),
    ).toMatchObject({ bpm: 126 }); // a range is not a number: the <sound> value is used
  });

  it('puts mid-piece key, meter and tempo changes at the start of their measure, after the bar line', () => {
    const { score: s } = parse(
      score(
        measure(1, note('C4', 16), attributes(4)) +
          measure(
            2,
            note('D4', 12),
            attributes(4, -3, 3, 4) + '<direction><sound tempo="60"/></direction>',
          ),
      ),
    );
    const interesting = s.elements.filter((e) => e.type !== 'note');
    expect(interesting.map((e) => `${e.type}@${'at' in e ? e.at : ''}`)).toEqual([
      'key@0',
      'meter@0',
      'bar@1',
      'key@1',
      'meter@1',
      'tempo@1',
    ]);
    expect(interesting[3]).toMatchObject({ fifths: -3 });
    expect(interesting[4]).toMatchObject({ meter: { numerator: 3, denominator: 4 } });
  });

  it('does not repeat an unchanged key, meter or tempo', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 16),
          attributes(4, 1) + '<direction><sound tempo="80"/></direction>',
        ) +
          measure(
            2,
            note('D4', 16),
            attributes(4, 1) + '<direction><sound tempo="80"/></direction>',
          ),
      ),
    );
    expect(s.elements.filter((e) => e.type === 'key')).toHaveLength(1);
    expect(s.elements.filter((e) => e.type === 'meter')).toHaveLength(1);
    expect(s.elements.filter((e) => e.type === 'tempo')).toHaveLength(1);
  });

  it('moves a change written at the very end of a measure to the start of the next', () => {
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 16) + '<attributes><key><fifths>2</fifths></key></attributes>',
          attributes(4),
        ) + measure(2, note('D4', 16)),
      ),
    );
    const keys = s.elements.filter((e) => e.type === 'key');
    expect(keys.map((k) => k.at)).toEqual([0, 1]);
    const order = s.elements.map((e) => e.type);
    expect(order.indexOf('bar')).toBeLessThan(order.lastIndexOf('key'));
  });
});

// --- Beams and slurs ----------------------------------------------------------------------------------------------

describe('parseMusicXml: beams and slurs', () => {
  it('marks a note as beamed to the previous when its first beam continues or ends', () => {
    const beam = (n: number, state: string) => `<beam number="${n}">${state}</beam>`;
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 2, { type: 'eighth', after: beam(1, 'begin') }) +
            note('D4', 2, { type: 'eighth', after: beam(1, 'continue') + beam(2, 'begin') }) +
            note('E4', 2, { type: 'eighth', after: beam(1, 'end') + beam(2, 'end') }) +
            note('F4', 2, { type: 'eighth' }) +
            note('G4', 8),
          attributes(4),
        ),
      ),
    );
    expect(noteElements(s.elements).map((n) => n.beamedToPrevious)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it('reads a file with no beams as unbeamed (the layout then draws flags)', () => {
    const { score: s } = parse(
      score(measure(1, note('C4', 2) + note('D4', 2) + note('E4', 12), attributes(4))),
    );
    expect(noteElements(s.elements).every((n) => !n.beamedToPrevious)).toBe(true);
  });

  it('turns <slur> pairs into slurs between practice notes, with nesting by number', () => {
    const slur = (type: string, n = 1) => `<slur type="${type}" number="${n}"/>`;
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4, { notations: slur('start', 1) }) +
            note('D4', 4, { notations: slur('start', 2) }) +
            note('E4', 4, { notations: slur('stop', 2) }) +
            note('F4', 4, { notations: slur('stop', 1) }),
          attributes(4),
        ) +
          measure(
            2,
            note('G4', 4, { notations: slur('start') }) +
              note('A4', 4, { notations: slur('stop') + slur('start') }) + // closes one, opens the next
              note('B4', 4) +
              note('C5', 4, { notations: slur('stop') }),
          ),
      ),
    );
    expect(voice.notes).toHaveLength(8);
    // In the order they close: the inner slur, the outer one, G4-A4, then the slur A4 opens and C5 closes.
    expect(s.slurs).toEqual([
      { from: 1, to: 2 },
      { from: 0, to: 3 },
      { from: 4, to: 5 },
      { from: 5, to: 7 },
    ]);
  });

  it('drops a slur that starts and stops on one note, and a stop with no start', () => {
    const slur = (type: string) => `<slur type="${type}" number="1"/>`;
    const { score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4, { notations: slur('stop') }) +
            note('D4', 4, { notations: slur('start') + slur('stop') }) +
            note('E4', 4, { notations: slur('start') }) + // never closed
            note('F4', 4),
          attributes(4),
        ),
      ),
    );
    expect(s.slurs).toEqual([]);
  });

  it('puts a slur that ends on the later half of a tie on the merged note', () => {
    const slur = (type: string) => `<slur type="${type}" number="1"/>`;
    const { voice, score: s } = parse(
      score(
        measure(
          1,
          note('C4', 4, { notations: slur('start') }) +
            note('D4', 4, { after: '<tie type="start"/>' }) +
            note('D4', 4, { after: '<tie type="stop"/>', notations: slur('stop') }) +
            note('E4', 4),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([60, 62, 64]);
    expect(s.slurs).toEqual([{ from: 0, to: 1 }]);
  });
});

// --- Parts and file structure ----------------------------------------------------------------------------------------------

describe('parseMusicXml: parts, metadata and file structure', () => {
  const twoParts = `<?xml version="1.0"?>
<score-partwise version="3.1">
  <work><work-title>Duet</work-title></work>
  <identification><creator type="lyricist">Someone</creator><creator type="composer">J. S. Test</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Violin I</part-name></score-part>
    <score-part id="P2"><part-name>Violin II</part-name></score-part>
    <score-part id="P3"><part-name>Silent</part-name></score-part>
  </part-list>
  <part id="P1">${measure(1, note('E5', 16), attributes(4))}</part>
  <part id="P2">${measure(1, note('C5', 16), attributes(4))}</part>
  <part id="P3">${measure(1, rest(16, { measureRest: true }), attributes(4))}</part>
</score-partwise>`;

  it('reads title, composer and part names; each part with notes is a voice, the first is practiced', () => {
    const result = parseMusicXml(twoParts);
    expect(result.warnings).toEqual([]);
    expect(result.tunes).toHaveLength(1);
    const tune = result.tunes[0]!;
    expect(tune).toMatchObject({ index: 0, title: 'Duet', composer: 'J. S. Test' });
    expect(tune.voices.map((v) => [v.id, v.name, v.notes])).toEqual([
      ['P1', 'Violin I', [76]],
      ['P2', 'Violin II', [72]],
    ]);
    expect(tune.warnings.join(' ')).toMatch(
      /2 parts \(P1 \(Violin I\), P2 \(Violin II\)\); the first one \(P1\)/,
    );
    const picked = buildAbcPracticeSequence(tune, { voiceId: 'P2' });
    expect(picked.status).toBe('ok');
  });

  it('falls back to the movement title, and to an empty title', () => {
    const base = (head: string) =>
      `<score-partwise>${head}${PART_LIST}<part id="P1">${measure(1, note('C4', 16), attributes(4))}</part></score-partwise>`;
    expect(parse(base('<movement-title>Mvt</movement-title>')).tune.title).toBe('Mvt');
    expect(parse(base('')).tune.title).toBe('');
    expect(parse(base('')).tune.composer).toBeUndefined();
  });

  it('copies the first part tempo to a part that has none', () => {
    const xml = `<score-partwise>
      <part-list><score-part id="P1"/><score-part id="P2"/></part-list>
      <part id="P1">${measure(1, '<direction><sound tempo="100"/></direction>' + note('E5', 16), attributes(4))}</part>
      <part id="P2">${measure(1, note('C5', 16), attributes(4))}</part>
    </score-partwise>`;
    const tune = parseMusicXml(xml).tunes[0]!;
    expect(tune.voices[1]!.score.elements.find((e) => e.type === 'tempo')).toMatchObject({
      mark: { bpm: 100 },
    });
  });

  it('reads score-timewise by regrouping it into parts', () => {
    const xml = `<score-timewise version="4.0">
      <work><work-title>Timewise</work-title></work>
      ${PART_LIST}
      <measure number="1"><part id="P1">${attributes(4)}${note('C4', 16)}</part></measure>
      <measure number="2"><part id="P1">${note('D4', 8)}${note('E4', 8)}</part></measure>
    </score-timewise>`;
    const { tune, voice, score: s } = parse(xml);
    expect(tune.title).toBe('Timewise');
    expect(voice.id).toBe('P1');
    expect(voice.name).toBe('Violin');
    expect(voice.notes).toEqual([60, 62, 64]);
    expect(s.barStartsWhole).toEqual([0, 1]);
  });

  it('reads a namespaced document and a document with a DOCTYPE, comments and CDATA', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<!-- exported by something -->
<m:score-partwise xmlns:m="http://www.musicxml.org/ns" version="4.0">
  <m:work><m:work-title><![CDATA[Tom & Jerry <1>]]></m:work-title></m:work>
  <m:part-list><m:score-part id="P1"><m:part-name>Violin &amp; Co</m:part-name></m:score-part></m:part-list>
  <m:part id="P1">
    <m:measure number="1">
      <m:attributes><m:divisions>4</m:divisions></m:attributes>
      <m:note><m:pitch><m:step>C</m:step><m:octave>4</m:octave></m:pitch><m:duration>16</m:duration></m:note>
    </m:measure>
  </m:part>
</m:score-partwise>`;
    const { tune, voice } = parse(xml);
    expect(tune.title).toBe('Tom & Jerry <1>');
    expect(voice.name).toBe('Violin & Co');
    expect(voice.notes).toEqual([60]);
  });

  it('is practicable: buildAbcPracticeSequence gives a piece with the rhythm and bars', () => {
    const { tune } = parse(
      score(
        measure(0, note('D5', 4, { type: 'quarter' }), attributes(4, 1), 'implicit="yes"') +
          measure(1, note('G5', 8, { type: 'half' }) + note('D5', 8, { type: 'half' })),
      ),
    );
    const result = buildAbcPracticeSequence(tune);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.notes.map((n) => n.note.label)).toEqual(['D5', 'G5', 'D5']);
    expect(result.lowestLabel).toBe('D5');
    expect(result.piece.pickupWhole).toBe(0.25);
    expect(result.piece.barCount).toBe(2);
    expect(result.piece.meter.display).toBe('4/4');
    expect(result.piece.keyAtStart).toMatchObject({ F: 1 });
    expect(result.piece.noteElements.map((n) => n.start)).toEqual([0, 0.25, 0.75]);
  });
});

// --- Bad and unsupported files ----------------------------------------------------------------------------------------------

describe('parseMusicXml: bad input never throws', () => {
  it('gives zero tunes and a warning for text that is not XML', () => {
    for (const text of [
      '',
      '   ',
      'X:1\nK:C\nCDEF|',
      'hello',
      '{"json": true}',
      '<',
      '<<<',
      '\u0000\u0001',
    ]) {
      const result = parseMusicXml(text);
      expect(result.tunes).toEqual([]);
      expect(result.warnings.length).toBeGreaterThan(0);
    }
  });

  it('gives zero tunes for malformed XML, naming the line', () => {
    const result = parseMusicXml('<score-partwise>\n  <part id="P1">\n  </score-partwise>');
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/line 3/);
  });

  it('refuses XML that is not a MusicXML score', () => {
    for (const text of ['<html><body>hi</body></html>', '<score-partwise-not/>', '<opus/>']) {
      const result = parseMusicXml(text);
      expect(result.tunes).toEqual([]);
      expect(result.warnings.join(' ')).toMatch(/not a MusicXML score/);
    }
  });

  it('gives zero tunes for a score with no part, and for parts with no measures', () => {
    expect(parseMusicXml(`<score-partwise>${PART_LIST}</score-partwise>`).tunes).toEqual([]);
    const empty = parseMusicXml(`<score-partwise>${PART_LIST}<part id="P1"/></score-partwise>`);
    expect(empty.tunes[0]!.voices[0]!.notes).toEqual([]);
    expect(buildAbcPracticeSequence(empty.tunes[0]!).status).toBe('empty');
  });

  it('refuses a file over the size limit', () => {
    const result = parseMusicXml(
      `<score-partwise>${' '.repeat(MAX_MUSICXML_TEXT_LENGTH)}</score-partwise>`,
    );
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/too large/);
  });

  it('survives every truncation and corruption of a real file without throwing', () => {
    const base = score(
      measure(
        1,
        '<direction><sound tempo="90"/></direction>' +
          note('C4', 4, {
            notations:
              '<slur type="start" number="1"/><technical><fingering>1</fingering></technical>',
          }) +
          note('E4', 4, { chord: true }) +
          rest(4) +
          note('D4', 4, { after: '<tie type="start"/>' }),
        attributes(4),
      ) + measure(2, note('D4', 16, { after: '<tie type="stop"/>' })),
    );
    // The catch-all in parseMusicXml answers "could not be read": seeing it would mean an internal exception.
    const internalFailure = 'This MusicXML file could not be read.';
    for (let cut = 0; cut < base.length; cut += 7) {
      const result = parseMusicXml(base.slice(0, cut));
      expect(Array.isArray(result.tunes)).toBe(true);
      expect(result.warnings).not.toContain(internalFailure);
    }
    for (let at = 0; at < base.length; at += 11) {
      const mangled = base.slice(0, at) + '<&>"' + base.slice(at + 3);
      const result = parseMusicXml(mangled);
      expect(result.warnings).not.toContain(internalFailure);
      for (const tune of result.tunes) expect(tune.warnings).not.toContain(internalFailure);
    }
  });

  it('does not expand entities declared in a DTD, and does not fetch external ones', () => {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE score-partwise [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<score-partwise><work><work-title>&xxe; &lol3; &#65;&#x42;</work-title></work>${PART_LIST}<part id="P1">${measure(1, note('C4', 16), attributes(4))}</part></score-partwise>`;
    const started = Date.now();
    const { tune } = parse(xml);
    expect(Date.now() - started).toBeLessThan(2000);
    // Unknown entities stay as written; character references are the only expansion.
    expect(tune.title).toBe('&xxe; &lol3; AB');
  });

  it('refuses a document nested too deeply, without overflowing the stack', () => {
    const deep =
      '<score-partwise>' + '<a>'.repeat(5000) + '</a>'.repeat(5000) + '</score-partwise>';
    const result = parseMusicXml(deep);
    expect(result.tunes).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/nested/);
  });
});

// --- Overlaps ----------------------------------------------------------------------------------------------------------------

describe('parseMusicXml: odd timing', () => {
  it('skips notes that overlap an earlier note of the same voice, with a warning', () => {
    const { voice, tune } = parse(
      score(
        measure(
          1,
          note('C4', 8, { voice: '1' }) +
            '<backup><duration>4</duration></backup>' +
            note('D4', 4, { voice: '1' }) + // overlaps the second half of C4, same voice
            note('E4', 8, { voice: '1' }),
          attributes(4),
        ),
      ),
    );
    expect(voice.notes).toEqual([60, 64]);
    expect(tune.warnings.join(' ')).toMatch(/overlapping/);
  });

  it('measures an over-long measure by how far the music goes', () => {
    const { score: s } = parse(
      score(measure(1, note('C4', 20), attributes(4)) + measure(2, note('D4', 16))),
    );
    expect(s.barStartsWhole).toEqual([0, 1.25]);
    expect(s.pickupWhole).toBe(0);
  });
});
