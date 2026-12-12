/**
 * MusicXML parser: MusicXML text -> the same `AbcParseResult` the ABC parser
 * produces, so everything downstream (the practice sequence, the timed
 * play-along, the staff display, finger numbers, Drilling) works on a MusicXML
 * piece with no change. This is a second *producer* of the shared score
 * contract (`../abc/abc-score.ts`), not a second pipeline.
 *
 * Supports `score-partwise`, and `score-timewise` by re-grouping it into
 * partwise form first. Never throws: a bad or unsupported file gives zero
 * tunes plus warnings.
 *
 * ## The mapping
 *
 * - One file is one piece: `tunes.length === 1` (a file with no part has none).
 *   Every `<part>` becomes a voice (`id` = the part id, `name` = `<part-name>`);
 *   like a multi-voice ABC tune, the first voice that has notes is the one
 *   practiced by default.
 * - **Which notes of a part.** A part may have several staves and several
 *   `<voice>`s. The app is monophonic and plays one line, so the *first staff
 *   that has notes* (lowest staff number) and, on it, the *first voice that has
 *   notes* are practiced; the rest is ignored, with a warning. Within a voice, a
 *   `<chord/>` group is reduced to its highest note (the top note's finger and
 *   tie are used) and a warning counts the chords.
 * - **Pitch.** `step` + `alter` + `octave` -> MIDI (`C4` = 60, `<alter>-1</alter>`
 *   on B is B-flat, never A-sharp) and a `NoteSpelling` that keeps the written
 *   spelling. Fractional alters (quarter tones) are rounded, with a warning.
 * - **Transposing parts.** With `<transpose>` the notes are converted to
 *   *sounding* pitch (diatonic + chromatic + octave-change), spelled with the
 *   interval's own letters, and the key signature follows; a warning says so.
 * - **Time.** All positions and durations are in whole notes:
 *   `<duration>` / (4 x `<divisions>`), with the divisions in force when the
 *   note is read (they may change mid-piece). Time within a measure follows the
 *   cursor, so `<backup>` and `<forward>` work; a measure's length is how far
 *   the cursor got, which also makes a short first measure (`implicit="yes"` or
 *   not) a pickup, by the same rule as ABC (a first bar shorter than the meter).
 *   Gaps in the practiced voice (a `<forward>`, a measure the voice skips) become
 *   invisible rests, so the voice's time stays continuous.
 * - **Written value.** `notated` is the `<type>` (and `<dot/>`s) when it agrees
 *   with the sounding duration and the tuplet ratio, else it is worked out from
 *   the duration, so the notation always shows something consistent with timing.
 * - **Rests** stay in the score (not in `notes`); `<rest measure="yes"/>` fills
 *   the measure. `print-object="no"` rests are invisible. Cue notes and unpitched
 *   notes take their time as invisible rests. **Grace notes take no time and are
 *   skipped**, with a warning.
 * - **Ties** (`<tie>`, or `<tied>` when a file has no `<tie>`) between notes of
 *   the same pitch merge into one practice note whose duration is the sum, as ABC
 *   ties do, even across a bar line. A tie between different pitches is kept as
 *   two notes (with a warning).
 * - **Tuplets** come from `<time-modification>` (actual-notes : normal-notes),
 *   grouped by `<tuplet type="start|stop">` when present, else by runs of equal
 *   ratio (closing at `actual` members, a different ratio, a note without
 *   modification, or the end of the measure). Nested tuplets are treated as one
 *   level (the outermost group), using the inner notes' combined ratio.
 * - **Beams.** A note is "beamed to the previous" when its first beam (`number`
 *   1) is `continue` or `end`. A file with no `<beam>` elements has no written
 *   beaming; the layout then draws flags. (Rests are never beamed.)
 * - **Slurs** (`<slur>`) become `AbcSlur`s between practice notes, by `number`;
 *   an unmatched or single-note slur is dropped, as in ABC.
 * - **Finger numbers**: `<technical><fingering>` with a single digit 0-4, else none.
 * - **Bars.** One bar per non-empty measure. The right barline's style (and
 *   `<repeat>`) gives the bar style: `repeat backward` -> `repeat-end`,
 *   `light-heavy` -> `final`, `light-light` / `heavy-heavy` / `heavy-light` ->
 *   `double`, anything else `single`; a left `repeat forward` makes the line
 *   before the measure `repeat-start` (merged with a `repeat-end` into
 *   `repeat-both`; on the first measure it is a leading bar line). A final
 *   measure with no `<barline>` gets no closing bar element (as ABC text with no
 *   final `|`). Repeats are drawn, **not expanded**; `<ending>`s (voltas) are
 *   ignored (ABC data has no volta either) and the music plays once, as written.
 * - **Key** from `<fifths>` (the mode is only for the display text), or from
 *   `<key-step>`/`<key-alter>` for a non-standard signature. **Meter** from
 *   `<beats>`/`<beat-type>` (`3+2` sums; the common/cut symbol only on 4/4 and
 *   2/2). **Tempo** from `<metronome>` (beat unit, dots, per-minute) or else
 *   `<sound tempo>` (quarter notes per minute). A part with no tempo of its own
 *   uses the first part's.
 *
 * ## Not handled (documented, never silently wrong)
 *
 * Grace notes, ornaments, lyrics, dynamics, multi-staff/multi-voice playing,
 * expanded repeats, voltas, mid-measure bar lines (ignored with a warning),
 * `senza-misura`, and a `<divisions>` that is missing (1 is assumed, with a
 * warning).
 *
 * Pure TypeScript, zero DOM/Node/React-Native imports.
 */

import type { NoteLetter, NoteSpelling } from '../notation/note-spelling.js';
import { spellMidi, spellingToMidi } from '../notation/note-spelling.js';
import {
  DEFAULT_METER,
  NO_KEY_OFFSETS,
  WHOLE_EPSILON,
  createMeter,
  type AbcBarStyle,
  type AbcMeter,
  type AbcScoreElement,
  type AbcSlur,
  type AbcTempoMark,
  type AbcTuplet,
  type AbcVoiceScore,
  type KeyOffsets,
} from '../abc/abc-score.js';
import {
  mergeBarStyles,
  offsetsForFifths,
  type AbcParseResult,
  type AbcTune,
  type AbcVoice,
} from '../abc/abc-parser.js';
import {
  MAX_XML_TEXT_LENGTH,
  childText,
  childrenNamed,
  firstChild,
  readXml,
  type XmlElement,
} from './xml-reader.js';

/** Longest MusicXML text accepted, in characters (the XML reader's own limit). */
export const MAX_MUSICXML_TEXT_LENGTH = MAX_XML_TEXT_LENGTH;

/** Largest numerator or denominator accepted in a time signature (as in the ABC parser). */
const MAX_METER_PART = 64;
/** A tempo above this is a typo; refusing it keeps the timeline from collapsing to nothing. */
const MAX_TEMPO_BPM = 1000;
/** Most parts read; a file with more is almost certainly not one violin piece. */
const MAX_PARTS = 64;
/** Largest `<divisions>` accepted. */
const MAX_DIVISIONS = 1_000_000;

const EPS = WHOLE_EPSILON;

// --- Small tables -------------------------------------------------------------------

const LETTER_SEMITONES: Readonly<Record<NoteLetter, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};
const LETTERS: readonly NoteLetter[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_INDEX: Readonly<Record<NoteLetter, number>> = {
  C: 0,
  D: 1,
  E: 2,
  F: 3,
  G: 4,
  A: 5,
  B: 6,
};

/** Written note value (`<type>`, `<beat-unit>`) as a fraction of a whole note. */
const NOTE_TYPE_WHOLE: Readonly<Record<string, number>> = {
  maxima: 8,
  long: 4,
  breve: 2,
  whole: 1,
  half: 1 / 2,
  quarter: 1 / 4,
  eighth: 1 / 8,
  '16th': 1 / 16,
  '32nd': 1 / 32,
  '64th': 1 / 64,
  '128th': 1 / 128,
  '256th': 1 / 256,
  '512th': 1 / 512,
  '1024th': 1 / 1024,
};

/** How far each mode moves the key signature from its parallel major's (the tonic's major key is `fifths - shift`). */
const MODE_FIFTHS_SHIFT: Readonly<Record<string, number>> = {
  major: 0,
  ionian: 0,
  minor: -3,
  aeolian: -3,
  dorian: -2,
  phrygian: -4,
  lydian: 1,
  mixolydian: -1,
  locrian: -5,
};

const TONIC_LETTER_ORDER: readonly NoteLetter[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

/** "G", "Em", "D dorian": the key as a short display string. Empty when the mode is `none`. */
function describeKey(fifths: number, mode: string | undefined): string {
  const name = (mode ?? 'major').toLowerCase();
  const shift = MODE_FIFTHS_SHIFT[name];
  if (shift === undefined) return '';
  const tonicFifths = fifths - shift;
  const letter = TONIC_LETTER_ORDER[(((tonicFifths + 1) % 7) + 7) % 7]!;
  const accidentals = Math.floor((tonicFifths + 1) / 7);
  const tonic = letter + (accidentals > 0 ? '#'.repeat(accidentals) : 'b'.repeat(-accidentals));
  if (name === 'major' || name === 'ionian') return tonic;
  if (name === 'minor' || name === 'aeolian') return `${tonic}m`;
  return `${tonic} ${name}`;
}

// --- Raw reading (pass 1): one part -> measures of slots and attribute items ------------

interface RawPitch {
  readonly step: NoteLetter;
  /** Integer semitone alteration, -2..+2. */
  readonly alter: number;
  readonly octave: number;
}

interface RawMember {
  readonly pitch: RawPitch;
  readonly finger: number | undefined;
  readonly tieStart: boolean;
  readonly tieStop: boolean;
}

interface MarkRef {
  readonly type: 'start' | 'stop' | 'continue';
  readonly number: string;
}

/** One sounding or silent event of one voice: a note (or a chord of them) or a rest. */
interface RawSlot {
  readonly kind: 'slot';
  readonly at: number;
  readonly duration: number;
  readonly staff: number;
  readonly voice: string;
  /** No pitch to play: a rest, a cue note, an unpitched or unreadable note. */
  readonly silent: boolean;
  /** For a silent slot: whether it is drawn (`print-object="no"` and cue/unpitched are not). */
  readonly visible: boolean;
  readonly members: RawMember[];
  /** The written value from `<type>` + `<dot/>`s, if given. */
  readonly writtenType: number | undefined;
  /** First beam (`number` 1) state, if any. */
  readonly beam: string | undefined;
  readonly slurs: MarkRef[];
  readonly tuplets: MarkRef[];
  readonly timeModification: { readonly actual: number; readonly normal: number } | undefined;
}

interface RawKeyItem {
  readonly kind: 'key';
  readonly at: number;
  readonly staff: number | undefined;
  /** Written position on the circle of fifths (for a standard key). */
  readonly fifths: number | undefined;
  readonly mode: string | undefined;
  /** Explicit offsets for a non-standard signature (`<key-step>`/`<key-alter>`). */
  readonly explicit: KeyOffsets | undefined;
}

interface RawTimeItem {
  readonly kind: 'time';
  readonly at: number;
  readonly staff: number | undefined;
  readonly meter: AbcMeter;
}

interface RawTransposeItem {
  readonly kind: 'transpose';
  readonly at: number;
  readonly staff: number | undefined;
  readonly chromatic: number;
  readonly diatonic: number | undefined;
  readonly octaveChange: number;
}

interface RawTempoItem {
  readonly kind: 'tempo';
  readonly at: number;
  readonly mark: AbcTempoMark;
}

type RawItem = RawSlot | RawKeyItem | RawTimeItem | RawTransposeItem | RawTempoItem;

interface RawBarline {
  readonly repeat: 'forward' | 'backward' | undefined;
  readonly style: string | undefined;
}

interface RawMeasure {
  readonly items: RawItem[];
  /** How far the cursor got: the measure's length in whole notes. */
  length: number;
  left: RawBarline | undefined;
  right: RawBarline | undefined;
}

interface RawPart {
  readonly id: string;
  readonly name: string | undefined;
  readonly measures: RawMeasure[];
}

/** Warnings, counted across the whole file and written out once at the end. */
class Diagnostics {
  readonly messages: string[] = [];
  private readonly counts = new Map<string, number>();

  warn(message: string): void {
    if (!this.messages.includes(message)) this.messages.push(message);
  }

  /** Counts an occurrence of a kind of thing; `flush` turns the counts into messages. */
  count(key: string): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  countOf(key: string): number {
    return this.counts.get(key) ?? 0;
  }
}

function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

function parseIntStrict(text: string | undefined): number | undefined {
  if (text === undefined || !/^[+-]?\d+$/.test(text.trim())) return undefined;
  return Number.parseInt(text.trim(), 10);
}

function parseNumberStrict(text: string | undefined): number | undefined {
  if (text === undefined || !/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(text.trim())) return undefined;
  return Number.parseFloat(text.trim());
}

/** Whole-note value of a `<type>` word with its dots (`2 - 2^-dots` times), or undefined. */
function writtenValue(typeWord: string | undefined, dots: number): number | undefined {
  if (typeWord === undefined) return undefined;
  const base = NOTE_TYPE_WHOLE[typeWord.trim()];
  if (base === undefined) return undefined;
  return base * (2 - 2 ** -dots);
}

function parseTimeSignature(time: XmlElement, diagnostics: Diagnostics): AbcMeter | undefined {
  if (firstChild(time, 'senza-misura')) return undefined;
  const pairs: Array<{ numerator: number; denominator: number }> = [];
  let pendingBeats: number | undefined;
  for (const child of time.children) {
    if (child.name === 'beats') {
      const parts = child.text.split('+').map((part) => parseIntStrict(part.trim()));
      pendingBeats = parts.every((part) => part !== undefined && part >= 1)
        ? parts.reduce<number>((sum, part) => sum + part!, 0)
        : undefined;
    } else if (child.name === 'beat-type' && pendingBeats !== undefined) {
      const denominator = parseIntStrict(child.text);
      if (denominator !== undefined) pairs.push({ numerator: pendingBeats, denominator });
      pendingBeats = undefined;
    }
  }
  const first = pairs[0];
  if (first === undefined) {
    diagnostics.warn('A time signature could not be read; it was ignored.');
    return undefined;
  }
  const { denominator } = first;
  let { numerator } = first;
  if (pairs.length > 1) {
    if (pairs.every((pair) => pair.denominator === first.denominator)) {
      numerator = pairs.reduce((sum, pair) => sum + pair.numerator, 0);
    } else {
      diagnostics.warn(
        'A composite time signature with different beat types is not supported; only its first part is used.',
      );
    }
  }
  if (
    numerator < 1 ||
    denominator < 1 ||
    numerator > MAX_METER_PART ||
    denominator > MAX_METER_PART
  ) {
    diagnostics.warn(`Unusable time signature ${numerator}/${denominator}; it was ignored.`);
    return undefined;
  }
  const symbolAttr = time.attributes.symbol;
  const symbol =
    symbolAttr === 'common' && numerator === 4 && denominator === 4
      ? 'common'
      : symbolAttr === 'cut' && numerator === 2 && denominator === 2
        ? 'cut'
        : undefined;
  return createMeter(numerator, denominator, symbol);
}

/** `<metronome>` -> a tempo mark, or undefined when it has no usable beat unit and per-minute number. */
function parseMetronome(
  metronome: XmlElement,
  label: string | undefined,
): AbcTempoMark | undefined {
  let beat: number | undefined;
  let dots = 0;
  let perMinute: number | undefined;
  let units = 0;
  for (const child of metronome.children) {
    if (child.name === 'beat-unit') {
      units += 1;
      if (units === 1) beat = NOTE_TYPE_WHOLE[child.text.trim()];
    } else if (child.name === 'beat-unit-dot' && units === 1) {
      dots += 1;
    } else if (child.name === 'per-minute') {
      perMinute = parseNumberStrict(child.text.replace(/^\s*(c\.?|ca\.?|circa)\s*/i, ''));
    }
  }
  // "quarter = half" style equations have a second beat unit and no per-minute: unsupported.
  if (
    beat === undefined ||
    perMinute === undefined ||
    !(perMinute > 0) ||
    perMinute > MAX_TEMPO_BPM
  ) {
    return undefined;
  }
  return { beatLengthWhole: beat * (2 - 2 ** -dots), bpm: perMinute, text: label };
}

/** A tempo from one `<direction>` (a `<metronome>` wins over a `<sound tempo>` in the same direction), or from a bare `<sound>`. */
function readDirectionTempo(direction: XmlElement): AbcTempoMark | undefined {
  let label: string | undefined;
  let metronome: XmlElement | undefined;
  for (const type of childrenNamed(direction, 'direction-type')) {
    const words = childText(type, 'words');
    if (label === undefined && words !== undefined && words.length <= 40) label = words;
    metronome ??= firstChild(type, 'metronome');
  }
  if (metronome) {
    const mark = parseMetronome(metronome, label);
    if (mark) return mark;
  }
  const sound = firstChild(direction, 'sound');
  return sound ? readSoundTempo(sound, label) : undefined;
}

function readSoundTempo(sound: XmlElement, label: string | undefined): AbcTempoMark | undefined {
  const bpm = parseNumberStrict(sound.attributes.tempo);
  if (bpm === undefined || !(bpm > 0) || bpm > MAX_TEMPO_BPM) return undefined;
  return { beatLengthWhole: 1 / 4, bpm, text: label };
}

function readBarline(barline: XmlElement): RawBarline {
  const repeat = firstChild(barline, 'repeat')?.attributes.direction;
  return {
    repeat: repeat === 'forward' || repeat === 'backward' ? repeat : undefined,
    style: childText(barline, 'bar-style'),
  };
}

function readKey(key: XmlElement, at: number, diagnostics: Diagnostics): RawKeyItem | undefined {
  const staff = parseIntStrict(key.attributes.number);
  const steps = childrenNamed(key, 'key-step');
  if (steps.length > 0) {
    const offsets: Record<NoteLetter, number> = { ...NO_KEY_OFFSETS };
    const stepElements = key.children;
    let pendingStep: NoteLetter | undefined;
    for (const child of stepElements) {
      if (child.name === 'key-step') {
        const letter = child.text.trim().toUpperCase();
        pendingStep = letter in LETTER_SEMITONES ? (letter as NoteLetter) : undefined;
      } else if (child.name === 'key-alter' && pendingStep !== undefined) {
        const alter = parseNumberStrict(child.text);
        if (alter !== undefined)
          offsets[pendingStep] = Math.max(-2, Math.min(2, Math.round(alter)));
        pendingStep = undefined;
      }
    }
    diagnostics.warn('A non-standard key signature was read as written (note by note).');
    return { kind: 'key', at, staff, fifths: undefined, mode: undefined, explicit: offsets };
  }
  const fifths = parseIntStrict(childText(key, 'fifths'));
  if (fifths === undefined) return undefined;
  if (Math.abs(fifths) > 14) {
    diagnostics.warn(
      `A key signature with ${fifths} sharps/flats cannot be written; it was ignored.`,
    );
    return undefined;
  }
  return {
    kind: 'key',
    at,
    staff,
    fifths,
    mode: childText(key, 'mode')?.toLowerCase(),
    explicit: undefined,
  };
}

/** Reads one `<part>` into measures of slots and attribute items (pass 1: the cursor, durations in whole notes). */
function readPart(
  part: XmlElement,
  id: string,
  name: string | undefined,
  diagnostics: Diagnostics,
): RawPart {
  const measures: RawMeasure[] = [];
  let divisions: number | undefined;
  /** Bar length of the time signature in force, for a `<rest measure="yes"/>` with no duration. */
  let barLength = DEFAULT_METER.barLengthWhole;

  const wholeOf = (ticks: number): number => {
    if (divisions === undefined) {
      diagnostics.warn(
        'A part has no <divisions> before its notes; 1 division per quarter is assumed.',
      );
      divisions = 1;
    }
    return ticks / (4 * divisions);
  };

  for (const measureElement of childrenNamed(part, 'measure')) {
    const measure: RawMeasure = { items: [], length: 0, left: undefined, right: undefined };
    let cursor = 0;
    let lastSlot: RawSlot | undefined;
    const advance = (to: number): void => {
      cursor = Math.max(0, to);
      if (cursor > measure.length) measure.length = cursor;
    };

    for (const child of measureElement.children) {
      switch (child.name) {
        case 'attributes': {
          const newDivisions = parseNumberStrict(childText(child, 'divisions'));
          if (newDivisions !== undefined) {
            if (newDivisions > 0 && newDivisions <= MAX_DIVISIONS) divisions = newDivisions;
            else
              diagnostics.warn(`Unusable <divisions> ${newDivisions}; the previous value is kept.`);
          }
          for (const key of childrenNamed(child, 'key')) {
            const item = readKey(key, cursor, diagnostics);
            if (item) measure.items.push(item);
          }
          for (const time of childrenNamed(child, 'time')) {
            const meter = parseTimeSignature(time, diagnostics);
            if (meter) {
              barLength = meter.barLengthWhole;
              measure.items.push({
                kind: 'time',
                at: cursor,
                staff: parseIntStrict(time.attributes.number),
                meter,
              });
            }
          }
          for (const transpose of childrenNamed(child, 'transpose')) {
            const chromatic = parseNumberStrict(childText(transpose, 'chromatic')) ?? 0;
            const diatonic = parseIntStrict(childText(transpose, 'diatonic'));
            const octaveChange = parseIntStrict(childText(transpose, 'octave-change')) ?? 0;
            measure.items.push({
              kind: 'transpose',
              at: cursor,
              staff: parseIntStrict(transpose.attributes.number),
              chromatic: Math.round(chromatic),
              diatonic,
              octaveChange,
            });
          }
          break;
        }
        case 'direction': {
          const mark = readDirectionTempo(child);
          if (mark) measure.items.push({ kind: 'tempo', at: cursor, mark });
          break;
        }
        case 'sound': {
          const mark = readSoundTempo(child, undefined);
          if (mark) measure.items.push({ kind: 'tempo', at: cursor, mark });
          break;
        }
        case 'backup': {
          const ticks = parseNumberStrict(childText(child, 'duration'));
          if (ticks !== undefined && ticks >= 0) advance(cursor - wholeOf(ticks));
          break;
        }
        case 'forward': {
          const ticks = parseNumberStrict(childText(child, 'duration'));
          if (ticks !== undefined && ticks >= 0) advance(cursor + wholeOf(ticks));
          break;
        }
        case 'barline': {
          const location = child.attributes.location ?? 'right';
          if (location === 'left') measure.left = readBarline(child);
          else if (location === 'middle') diagnostics.count('mid-measure barline');
          else measure.right = readBarline(child);
          break;
        }
        case 'note': {
          const slot = readNote(child, cursor, lastSlot, diagnostics, wholeOf, barLength);
          if (slot === 'chord-member-merged') break;
          if (slot === undefined) break;
          measure.items.push(slot);
          lastSlot = slot;
          if (firstChild(child, 'chord') === undefined) advance(slot.at + slot.duration);
          break;
        }
        default:
          break;
      }
    }
    measures.push(measure);
  }
  return { id, name, measures };
}

/**
 * Reads one `<note>`. Returns the new slot, `'chord-member-merged'` when the
 * note was a `<chord/>` member folded into `lastSlot`, or `undefined` when the
 * note is skipped (a grace note, or one with no usable duration).
 */
function readNote(
  note: XmlElement,
  cursor: number,
  lastSlot: RawSlot | undefined,
  diagnostics: Diagnostics,
  wholeOf: (ticks: number) => number,
  barLength: number,
): RawSlot | 'chord-member-merged' | undefined {
  if (firstChild(note, 'grace')) {
    diagnostics.count('grace note');
    return undefined;
  }

  const staff = parseIntStrict(childText(note, 'staff')) ?? 1;
  const voice = childText(note, 'voice') ?? '1';
  const isChord = firstChild(note, 'chord') !== undefined;
  const isRest = firstChild(note, 'rest') !== undefined;
  const isCue = firstChild(note, 'cue') !== undefined;
  const isUnpitched = firstChild(note, 'unpitched') !== undefined;
  const printObject = note.attributes['print-object'] !== 'no';
  const measureRest = isRest && firstChild(note, 'rest')?.attributes.measure === 'yes';

  const dots = childrenNamed(note, 'dot').length;
  const typeWord = childText(note, 'type');
  const written = writtenValue(typeWord, dots);

  const modificationElement = firstChild(note, 'time-modification');
  let timeModification: RawSlot['timeModification'];
  if (modificationElement) {
    const actual = parseIntStrict(childText(modificationElement, 'actual-notes'));
    const normal = parseIntStrict(childText(modificationElement, 'normal-notes'));
    if (actual !== undefined && normal !== undefined && actual >= 1 && normal >= 1) {
      timeModification = { actual, normal };
    }
  }

  // Duration: the explicit <duration> in divisions, else derived from the written value.
  const ticks = parseNumberStrict(childText(note, 'duration'));
  let duration: number | undefined;
  if (ticks !== undefined && ticks >= 0) {
    duration = wholeOf(ticks);
  } else if (measureRest) {
    duration = barLength;
  } else if (written !== undefined) {
    duration = written * (timeModification ? timeModification.normal / timeModification.actual : 1);
    diagnostics.warn('A note has no <duration>; its length was taken from its written value.');
  }
  if (duration === undefined) {
    diagnostics.warn('A note has no usable duration and was skipped.');
    return undefined;
  }
  if (duration <= EPS) {
    diagnostics.count('zero-length note');
    return undefined;
  }

  // Marks on the note (and, for a chord, on every member).
  const slurs: MarkRef[] = [];
  const tuplets: MarkRef[] = [];
  let finger: number | undefined;
  let tiedStart = false;
  let tiedStop = false;
  for (const notations of childrenNamed(note, 'notations')) {
    for (const mark of notations.children) {
      if (mark.name === 'slur' || mark.name === 'tuplet') {
        const type = mark.attributes.type;
        if (type === 'start' || type === 'stop' || type === 'continue') {
          (mark.name === 'slur' ? slurs : tuplets).push({
            type,
            number: mark.attributes.number ?? '1',
          });
        }
      } else if (mark.name === 'tied') {
        if (mark.attributes.type === 'start') tiedStart = true;
        else if (mark.attributes.type === 'stop') tiedStop = true;
      } else if (mark.name === 'technical' && finger === undefined) {
        for (const fingering of childrenNamed(mark, 'fingering')) {
          const text = fingering.text.trim();
          if (/^[0-4]$/.test(text)) {
            finger = Number(text);
            break;
          }
        }
      }
    }
  }
  const tieElements = childrenNamed(note, 'tie');
  const tieStart =
    tieElements.length > 0 ? tieElements.some((t) => t.attributes.type === 'start') : tiedStart;
  const tieStop =
    tieElements.length > 0 ? tieElements.some((t) => t.attributes.type === 'stop') : tiedStop;

  // The pitch, if it is a pitched note.
  let member: RawMember | undefined;
  let silent = isRest || isCue || isUnpitched;
  let visible = isRest ? printObject : false;
  if (isCue) diagnostics.count('cue note');
  if (isUnpitched && !isRest) diagnostics.count('unpitched note');
  if (!silent) {
    const pitch = readPitch(firstChild(note, 'pitch'), diagnostics);
    if (pitch === undefined) {
      silent = true;
      visible = false;
      diagnostics.count('unreadable pitch');
    } else {
      member = { pitch, finger, tieStart, tieStop };
    }
  }

  if (isChord) {
    if (lastSlot !== undefined && lastSlot.staff === staff && lastSlot.voice === voice) {
      if (member && !lastSlot.silent) {
        lastSlot.members.push(member);
        lastSlot.slurs.push(...slurs);
        lastSlot.tuplets.push(...tuplets);
      }
      return 'chord-member-merged';
    }
    // A chord member with nothing to join: keep it as a note at the same time as the previous one.
  }

  const beamElement = childrenNamed(note, 'beam').find((b) => (b.attributes.number ?? '1') === '1');
  return {
    kind: 'slot',
    at: isChord && lastSlot ? lastSlot.at : cursor,
    duration,
    staff,
    voice,
    silent,
    visible,
    members: member ? [member] : [],
    writtenType: measureRest ? undefined : written,
    beam: beamElement?.text.trim() || undefined,
    slurs,
    tuplets,
    timeModification,
  };
}

function readPitch(pitch: XmlElement | undefined, diagnostics: Diagnostics): RawPitch | undefined {
  if (!pitch) return undefined;
  const stepText = childText(pitch, 'step')?.toUpperCase();
  const octave = parseIntStrict(childText(pitch, 'octave'));
  if (stepText === undefined || !(stepText in LETTER_SEMITONES)) return undefined;
  if (octave === undefined || octave < -1 || octave > 10) return undefined;
  const alterText = childText(pitch, 'alter');
  let alter = 0;
  if (alterText !== undefined) {
    const raw = parseNumberStrict(alterText);
    if (raw === undefined) return undefined;
    if (!Number.isInteger(raw)) diagnostics.count('microtonal alter');
    alter = Math.round(raw) || 0; // never -0
    if (Math.abs(alter) > 2) return undefined;
  }
  return { step: stepText as NoteLetter, alter, octave };
}

// --- Transposition -----------------------------------------------------------------

interface Transposition {
  readonly chromatic: number;
  readonly diatonic: number;
  readonly octaveChange: number;
}

const NO_TRANSPOSITION: Transposition = { chromatic: 0, diatonic: 0, octaveChange: 0 };

/** The diatonic steps a chromatic interval of `semitones` (-11..11) usually spans, for a `<transpose>` that omits `<diatonic>`. */
function diatonicForChromatic(semitones: number): number {
  const table = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
  const steps = table[Math.abs(semitones)] ?? 0;
  return semitones < 0 ? -steps : steps;
}

function isTransposing(t: Transposition): boolean {
  return t.chromatic !== 0 || t.diatonic !== 0 || t.octaveChange !== 0;
}

/** Sounding spelling of a written pitch under `<transpose>`: the letter moves by the diatonic interval, the accidental absorbs the chromatic one. */
function transposeWritten(pitch: RawPitch, t: Transposition): NoteSpelling {
  const written: NoteSpelling = {
    letter: pitch.step,
    accidental: pitch.alter,
    octave: pitch.octave,
  };
  if (!isTransposing(t)) return written;
  const midi = spellingToMidi(written) + t.chromatic + 12 * t.octaveChange;
  const letterPosition =
    pitch.octave * 7 + LETTER_INDEX[pitch.step] + t.diatonic + 7 * t.octaveChange;
  const letterIndex = ((letterPosition % 7) + 7) % 7;
  const octave = Math.floor(letterPosition / 7);
  const letter = LETTERS[letterIndex]!;
  const accidental = midi - (12 * (octave + 1) + LETTER_SEMITONES[letter]);
  if (Math.abs(accidental) > 2) return spellMidi(midi);
  return { letter, accidental, octave };
}

/** How many steps around the circle of fifths a transposition moves the key signature. */
function fifthsShiftOf(t: Transposition): number {
  let best: number | undefined;
  for (let f = -14; f <= 14; f += 1) {
    const chromaticFits = (((7 * f - t.chromatic) % 12) + 12) % 12 === 0;
    const diatonicFits = (((4 * f - t.diatonic) % 7) + 7) % 7 === 0;
    if (chromaticFits && diatonicFits && (best === undefined || Math.abs(f) < Math.abs(best))) {
      best = f;
    }
  }
  if (best !== undefined) return best;
  // Inconsistent intervals: follow the chromatic distance alone.
  const f = (((7 * t.chromatic) % 12) + 12) % 12;
  return f > 6 ? f - 12 : f;
}

// --- Building the voice (pass 2) -------------------------------------------------------

interface TupletGroup {
  readonly id: number;
  readonly actual: number;
  readonly normal: number;
  members: number;
}

interface DraftPiece {
  duration: number;
  notated: number;
  group: TupletGroup | undefined;
  indexInGroup: number;
}

interface DraftNote {
  readonly type: 'note';
  readonly noteIndex: number;
  readonly start: number;
  readonly bar: number;
  readonly beamed: boolean;
  readonly midi: number;
  readonly pieces: DraftPiece[];
}

interface DraftRest {
  readonly type: 'rest';
  readonly start: number;
  readonly bar: number;
  readonly visible: boolean;
  readonly piece: DraftPiece;
}

type Draft = DraftNote | DraftRest | AbcScoreElement;

function isDraftNote(draft: Draft): draft is DraftNote {
  return draft.type === 'note' && 'pieces' in draft;
}
function isDraftRest(draft: Draft): draft is DraftRest {
  return draft.type === 'rest' && 'piece' in draft;
}

function barStyleOfBarline(barline: RawBarline | undefined): AbcBarStyle {
  if (barline === undefined) return 'single';
  if (barline.repeat === 'backward') return 'repeat-end';
  if (barline.repeat === 'forward') return 'repeat-start';
  switch (barline.style) {
    case 'light-heavy':
      return 'final';
    case 'light-light':
    case 'heavy-heavy':
    case 'heavy-light':
      return 'double';
    default:
      return 'single';
  }
}

/** A written key as sounding offsets, shifted by the transposition in force. */
function keyElementFor(
  item: RawKeyItem,
  transposition: Transposition,
  at: number,
): Extract<AbcScoreElement, { type: 'key' }> {
  if (item.explicit) return { type: 'key', at, offsets: item.explicit, fifths: undefined };
  const fifths =
    (item.fifths ?? 0) + (isTransposing(transposition) ? fifthsShiftOf(transposition) : 0);
  const clamped = Math.abs(fifths) > 14 ? 0 : fifths;
  return { type: 'key', at, offsets: offsetsForFifths(clamped), fifths: clamped };
}

function sameOffsets(a: KeyOffsets, b: KeyOffsets): boolean {
  return LETTERS.every((letter) => a[letter] === b[letter]);
}

function sameMeter(a: AbcMeter, b: AbcMeter): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator && a.symbol === b.symbol;
}

function sameTempo(a: AbcTempoMark, b: AbcTempoMark): boolean {
  return (
    Math.abs(a.beatLengthWhole - b.beatLengthWhole) <= EPS && a.bpm === b.bpm && a.text === b.text
  );
}

const ITEM_RANK: Readonly<Record<RawItem['kind'], number>> = {
  transpose: 0,
  key: 1,
  time: 2,
  tempo: 3,
  slot: 4,
};

interface VoiceBuild {
  readonly voice: AbcVoice;
  readonly keyText: string;
  readonly meterAtStart: AbcMeter | undefined;
  readonly tempoAtStart: AbcTempoMark | undefined;
}

/** Picks the staff and voice to practice: the lowest staff with pitched notes, and its first voice with pitched notes. */
function chooseLine(
  part: RawPart,
): { staff: number; voice: string; otherLines: number } | undefined {
  const lines: Array<{ staff: number; voice: string }> = [];
  for (const measure of part.measures) {
    for (const item of measure.items) {
      if (item.kind !== 'slot' || item.silent || item.members.length === 0) continue;
      if (!lines.some((line) => line.staff === item.staff && line.voice === item.voice)) {
        lines.push({ staff: item.staff, voice: item.voice });
      }
    }
  }
  if (lines.length === 0) return undefined;
  const staff = Math.min(...lines.map((line) => line.staff));
  const chosen = lines.find((line) => line.staff === staff)!;
  return { staff, voice: chosen.voice, otherLines: lines.length - 1 };
}

function buildVoice(part: RawPart, diagnostics: Diagnostics): VoiceBuild {
  const line = chooseLine(part);
  const staff = line?.staff ?? 1;
  if (line && line.otherLines > 0) {
    diagnostics.warn(
      `Part "${part.id}" has more than one staff or voice; only staff ${line.staff}, voice ${line.voice} is practiced.`,
    );
  }
  const appliesToStaff = (item: RawItem): boolean =>
    !('staff' in item) || item.staff === undefined || item.staff === staff;

  const drafts: Draft[] = [];
  const notes: number[] = [];
  const spellings: NoteSpelling[] = [];
  const fingers: Array<number | undefined> = [];
  const slurs: AbcSlur[] = [];
  const openSlurs = new Map<string, number>();
  const barStarts: number[] = [];

  let transposition: Transposition = NO_TRANSPOSITION;
  let currentKey: RawKeyItem | undefined;
  let currentKeyOffsets: KeyOffsets | undefined;
  let currentMeter: AbcMeter | undefined;
  let currentTempo: AbcTempoMark | undefined;
  let nextGroupId = 0;
  let openGroup: { group: TupletGroup; explicit: boolean; depth: number } | undefined;
  let warnedTranspose = false;

  const warnTransposition = (): void => {
    if (warnedTranspose || !isTransposing(transposition)) return;
    warnedTranspose = true;
    diagnostics.warn(
      `Part "${part.id}" is for a transposing instrument (${transposition.chromatic} semitones, ${transposition.diatonic} steps, ${transposition.octaveChange} octaves); its notes are converted to sounding pitch.`,
    );
  };

  const emitKey = (at: number, force: boolean): void => {
    if (!currentKey) return;
    const element = keyElementFor(currentKey, transposition, at);
    if (!force && currentKeyOffsets && sameOffsets(currentKeyOffsets, element.offsets)) return;
    currentKeyOffsets = element.offsets;
    drafts.push(element);
  };

  // --- Header: what is in force at position 0 of the first measure ---
  const firstMeasure = part.measures[0];
  const headerItems =
    firstMeasure?.items.filter((item) => item.kind !== 'slot' && item.at <= EPS) ?? [];
  const consumedHeader = new Set<RawItem>();
  for (const item of headerItems) {
    if (item.kind === 'transpose' && appliesToStaff(item)) {
      transposition = {
        chromatic: item.chromatic,
        diatonic: item.diatonic ?? diatonicForChromatic(item.chromatic),
        octaveChange: item.octaveChange,
      };
      consumedHeader.add(item);
    }
  }
  warnTransposition();
  for (const item of headerItems) {
    if (item.kind === 'key' && appliesToStaff(item)) {
      currentKey = item;
      consumedHeader.add(item);
    } else if (item.kind === 'time' && appliesToStaff(item)) {
      currentMeter = item.meter;
      consumedHeader.add(item);
    } else if (item.kind === 'tempo' && currentTempo === undefined) {
      currentTempo = item.mark;
      consumedHeader.add(item);
    } else if (item.kind === 'tempo') {
      consumedHeader.add(item);
    }
  }
  const keyText =
    currentKey?.fifths !== undefined
      ? describeKey(
          currentKey.fifths + (isTransposing(transposition) ? fifthsShiftOf(transposition) : 0),
          currentKey.mode,
        )
      : '';
  currentKey ??= {
    kind: 'key',
    at: 0,
    staff: undefined,
    fifths: 0,
    mode: undefined,
    explicit: undefined,
  };
  emitKey(0, true);
  const meterAtStart = currentMeter;
  if (currentMeter) drafts.push({ type: 'meter', at: 0, meter: currentMeter });
  const tempoAtStart = currentTempo;
  if (currentTempo) drafts.push({ type: 'tempo', at: 0, mark: currentTempo });
  const barLengthAtStart = (meterAtStart ?? DEFAULT_METER).barLengthWhole;

  // --- Walk the measures ---
  let position = 0;
  let barCount = 0;
  let lastBarDraft: Extract<AbcScoreElement, { type: 'bar' }> | undefined;
  let lastBarDraftIndex = -1;
  let carry: RawItem[] = [];
  let pendingTie: DraftNote | undefined;
  let overlapSeen = false;

  const closeImplicitGroup = (): void => {
    if (openGroup && !openGroup.explicit) openGroup = undefined;
  };

  /** A rest of `[from, to)` in whole notes from the measure start, for time the voice does not fill. */
  const fillGap = (measureStart: number, from: number, to: number, bar: number): void => {
    if (to - from <= EPS) return;
    pendingTie = undefined; // a tie cannot reach across silence
    drafts.push({
      type: 'rest',
      start: measureStart + from,
      bar,
      visible: false,
      piece: { duration: to - from, notated: to - from, group: undefined, indexInGroup: 0 },
    });
    diagnostics.count('filled gap');
  };

  for (const measure of part.measures) {
    const length = measure.length;
    const hasContent = length > EPS;
    const measureStart = position;
    const bar = hasContent ? barCount : Math.max(0, barCount - 1);

    // Left repeat sign: the bar line before this measure.
    if (measure.left?.repeat === 'forward' && hasContent) {
      if (lastBarDraft) {
        const merged = {
          ...lastBarDraft,
          style: mergeBarStyles(lastBarDraft.style, 'repeat-start'),
        };
        drafts[lastBarDraftIndex] = merged;
        lastBarDraft = merged;
      } else {
        const leading: AbcScoreElement = {
          type: 'bar',
          at: measureStart,
          style: 'repeat-start',
          after: -1,
        };
        drafts.push(leading);
        lastBarDraft = leading;
        lastBarDraftIndex = drafts.length - 1;
      }
    }
    if (hasContent) {
      barStarts.push(measureStart);
      barCount += 1;
    }

    // Items of this measure (plus the ones deferred from the end of the previous one), in time order.
    const items = [...carry, ...measure.items.filter((item) => !consumedHeader.has(item))];
    carry = [];
    items.sort((a, b) => {
      const byTime = a.at - b.at;
      if (Math.abs(byTime) > EPS) return byTime;
      return ITEM_RANK[a.kind] - ITEM_RANK[b.kind];
    });

    let voiceCursor = 0;
    closeImplicitGroup();
    for (const item of items) {
      if (item.kind === 'slot') {
        if (!line || item.staff !== line.staff || item.voice !== line.voice) continue;
        if (item.at < voiceCursor - EPS) {
          if (!overlapSeen) {
            overlapSeen = true;
            diagnostics.warn(
              `Part "${part.id}" has overlapping notes in one voice; the overlapping notes were skipped.`,
            );
          }
          continue;
        }
        fillGap(measureStart, voiceCursor, item.at, bar);
        voiceCursor = item.at + item.duration;
        pendingTie = addSlot(item, measureStart, bar, pendingTie);
        continue;
      }
      if (!appliesToStaff(item)) continue;
      const at = item.at;
      if (hasContent && at >= length - EPS) {
        carry.push({ ...item, at: 0 } as RawItem);
        continue;
      }
      if (at > voiceCursor + EPS) {
        fillGap(measureStart, voiceCursor, at, bar);
        voiceCursor = at;
      }
      const absolute = measureStart + at;
      if (item.kind === 'transpose') {
        transposition = {
          chromatic: item.chromatic,
          diatonic: item.diatonic ?? diatonicForChromatic(item.chromatic),
          octaveChange: item.octaveChange,
        };
        warnTransposition();
        emitKey(absolute, false);
      } else if (item.kind === 'key') {
        currentKey = item;
        emitKey(absolute, false);
      } else if (item.kind === 'time') {
        if (!currentMeter || !sameMeter(currentMeter, item.meter)) {
          currentMeter = item.meter;
          drafts.push({ type: 'meter', at: absolute, meter: item.meter });
        }
      } else if (!currentTempo || !sameTempo(currentTempo, item.mark)) {
        currentTempo = item.mark;
        drafts.push({ type: 'tempo', at: absolute, mark: item.mark });
      }
    }
    if (hasContent) {
      fillGap(measureStart, voiceCursor, length, bar);
      closeImplicitGroup();
      openGroup = undefined;
      position = measureStart + length;
      const isLast = measure === part.measures[part.measures.length - 1];
      if (!isLast || measure.right !== undefined) {
        const style = barStyleOfBarline(measure.right);
        const element: AbcScoreElement = { type: 'bar', at: position, style, after: bar };
        drafts.push(element);
        lastBarDraft = element;
        lastBarDraftIndex = drafts.length - 1;
      } else {
        lastBarDraft = undefined;
      }
    }
  }

  // --- Slot handling (closure over the build state) ---
  function addSlot(
    slot: RawSlot,
    measureStart: number,
    bar: number,
    previousTie: DraftNote | undefined,
  ): DraftNote | undefined {
    const start = measureStart + slot.at;
    const piece = makePiece(slot);
    if (slot.silent || slot.members.length === 0) {
      drafts.push({ type: 'rest', start, bar, visible: slot.visible, piece });
      return undefined;
    }
    if (slot.members.length > 1) diagnostics.count('chord');
    // The top note of a chord (the highest written pitch); the first of equals.
    let top = slot.members[0]!;
    for (const member of slot.members) {
      if (pitchOrder(member.pitch) > pitchOrder(top.pitch)) top = member;
    }
    const spelling = transposeWritten(top.pitch, transposition);
    const midi = spellingToMidi(spelling);

    // A tie from the previous note: merge when it has the same pitch.
    if (previousTie) {
      if (top.tieStop && previousTie.midi === midi) {
        previousTie.pieces.push(piece);
        closeSlurs(slot, previousTie.noteIndex);
        openSlursOf(slot, previousTie.noteIndex);
        return top.tieStart ? previousTie : undefined;
      }
      if (previousTie.midi !== midi) {
        diagnostics.warn('A tie joins two different pitches; both notes are included.');
      }
    }

    const noteIndex = notes.length;
    const draft: DraftNote = {
      type: 'note',
      noteIndex,
      start,
      bar,
      beamed: slot.beam === 'continue' || slot.beam === 'end',
      midi,
      pieces: [piece],
    };
    drafts.push(draft);
    notes.push(midi);
    spellings.push(spelling);
    fingers.push(top.finger);
    closeSlurs(slot, noteIndex);
    openSlursOf(slot, noteIndex);
    return top.tieStart ? draft : undefined;
  }

  function closeSlurs(slot: RawSlot, noteIndex: number): void {
    for (const mark of slot.slurs) {
      if (mark.type !== 'stop') continue;
      const from = openSlurs.get(mark.number);
      openSlurs.delete(mark.number);
      if (from !== undefined && noteIndex > from) slurs.push({ from, to: noteIndex });
    }
  }

  function openSlursOf(slot: RawSlot, noteIndex: number): void {
    for (const mark of slot.slurs) {
      if (mark.type === 'start') openSlurs.set(mark.number, noteIndex);
    }
  }

  /** Builds the piece for a slot, assigning it to a tuplet group. */
  function makePiece(slot: RawSlot): DraftPiece {
    const modification = slot.timeModification;
    let notated = slot.duration;
    if (modification) {
      notated = (slot.duration * modification.actual) / modification.normal;
    }
    if (slot.writtenType !== undefined) {
      const expected = modification
        ? (slot.writtenType * modification.normal) / modification.actual
        : slot.writtenType;
      if (Math.abs(expected - slot.duration) <= 1e-6) notated = slot.writtenType;
    }

    let group: TupletGroup | undefined;
    let indexInGroup = 0;
    const starts = slot.tuplets.filter((mark) => mark.type === 'start').length;
    const stops = slot.tuplets.filter((mark) => mark.type === 'stop').length;
    if (starts > 0 && modification) {
      if (openGroup?.explicit) {
        openGroup.depth += starts; // nested: stays one level
      } else {
        openGroup = {
          group: {
            id: nextGroupId,
            actual: modification.actual,
            normal: modification.normal,
            members: 0,
          },
          explicit: true,
          depth: starts,
        };
        nextGroupId += 1;
      }
    }
    if (modification) {
      if (
        openGroup &&
        !openGroup.explicit &&
        (openGroup.group.actual !== modification.actual ||
          openGroup.group.normal !== modification.normal)
      ) {
        openGroup = undefined;
      }
      if (!openGroup) {
        openGroup = {
          group: {
            id: nextGroupId,
            actual: modification.actual,
            normal: modification.normal,
            members: 0,
          },
          explicit: false,
          depth: 0,
        };
        nextGroupId += 1;
      }
      group = openGroup.group;
      indexInGroup = group.members;
      group.members += 1;
      if (!openGroup.explicit && group.members >= group.actual) openGroup = undefined;
    } else if (openGroup && !openGroup.explicit) {
      openGroup = undefined;
    }
    if (stops > 0 && openGroup?.explicit) {
      openGroup.depth -= stops;
      if (openGroup.depth <= 0) openGroup = undefined;
    }
    return { duration: slot.duration, notated, group, indexInGroup };
  }

  // --- Finish: freeze the drafts into score elements ---
  const tupletOf = (piece: DraftPiece): AbcTuplet | undefined =>
    piece.group
      ? {
          id: piece.group.id,
          actual: piece.group.actual,
          normal: piece.group.normal,
          size: piece.group.members,
          index: piece.indexInGroup,
        }
      : undefined;

  const elements: AbcScoreElement[] = [];
  for (const draft of drafts) {
    if (isDraftNote(draft)) {
      const first = draft.pieces[0]!;
      let duration = 0;
      let notated = 0;
      let sameGroup = true;
      for (const piece of draft.pieces) {
        duration += piece.duration;
        notated += piece.notated;
        if (piece.group?.id !== first.group?.id) sameGroup = false;
      }
      elements.push({
        type: 'note',
        noteIndex: draft.noteIndex,
        start: draft.start,
        duration,
        notated: sameGroup ? notated : duration,
        beamedToPrevious: draft.beamed,
        tuplet: sameGroup ? tupletOf(first) : undefined,
        bar: draft.bar,
      });
    } else if (isDraftRest(draft)) {
      elements.push({
        type: 'rest',
        start: draft.start,
        duration: draft.piece.duration,
        notated: draft.piece.notated,
        visible: draft.visible,
        beamedToPrevious: false,
        tuplet: tupletOf(draft.piece),
        bar: draft.bar,
      });
    } else {
      elements.push(draft);
    }
  }

  const pickupWhole =
    barCount > 1 && barStarts[1] !== undefined && barStarts[1] < barLengthAtStart - EPS
      ? barStarts[1]
      : 0;
  const score: AbcVoiceScore = {
    elements:
      notes.length === 0
        ? elements.filter((e) => e.type === 'key' || e.type === 'meter' || e.type === 'tempo')
        : elements,
    totalWhole: notes.length === 0 ? 0 : position,
    barCount: notes.length === 0 ? 0 : barCount,
    barStartsWhole: notes.length === 0 ? [] : barStarts,
    pickupWhole: notes.length === 0 ? 0 : pickupWhole,
    slurs,
  };
  return {
    voice: {
      id: part.id,
      name: part.name,
      notes,
      spellings,
      fingers,
      score,
    },
    keyText,
    meterAtStart,
    tempoAtStart,
  };
}

/** Sort key for "which chord member is higher": octave, then the sounding semitone within it. */
function pitchOrder(pitch: RawPitch): number {
  return spellingToMidi({ letter: pitch.step, accidental: pitch.alter, octave: pitch.octave });
}

// --- Entry point ---------------------------------------------------------------------

/** Re-groups a `score-timewise` document (measures containing parts) into partwise form. */
function timewiseToPartwise(root: XmlElement): XmlElement {
  const partOrder: string[] = [];
  const partMeasures = new Map<string, XmlElement[]>();
  for (const measure of childrenNamed(root, 'measure')) {
    for (const part of childrenNamed(measure, 'part')) {
      const id = part.attributes.id ?? '';
      if (!partMeasures.has(id)) {
        partMeasures.set(id, []);
        partOrder.push(id);
      }
      partMeasures.get(id)!.push({
        name: 'measure',
        attributes: measure.attributes,
        children: part.children,
        text: '',
      });
    }
  }
  const parts: XmlElement[] = partOrder.map((id) => ({
    name: 'part',
    attributes: { id },
    children: partMeasures.get(id)!,
    text: '',
  }));
  return {
    name: 'score-partwise',
    attributes: root.attributes,
    children: [...root.children.filter((child) => child.name !== 'measure'), ...parts],
    text: '',
  };
}

/**
 * The text of the first `<credit>` of the given `<credit-type>` ("title", "composer"), the words
 * joined with a space: where Finale and Sibelius put a score's title when it has no `<work-title>`.
 */
function creditText(root: XmlElement, creditType: string): string | undefined {
  for (const credit of childrenNamed(root, 'credit')) {
    if (!childrenNamed(credit, 'credit-type').some((t) => t.text.trim() === creditType)) continue;
    const words = childrenNamed(credit, 'credit-words')
      .map((w) => w.text.trim())
      .filter((w) => w !== '')
      .join(' ');
    if (words !== '') return words;
  }
  return undefined;
}

const NOT_MUSICXML =
  'This file is not a MusicXML score (expected a <score-partwise> or <score-timewise> document).';

/**
 * Parses MusicXML text (`score-partwise`, or `score-timewise`) into the same
 * result as `parseAbc`. Never throws: a file that cannot be read gives no
 * tunes and a warning saying why. See the module comment for the full mapping.
 */
export function parseMusicXml(text: string): AbcParseResult {
  try {
    return parseMusicXmlUnchecked(text);
  } catch {
    return { tunes: [], warnings: ['This MusicXML file could not be read.'] };
  }
}

function parseMusicXmlUnchecked(text: string): AbcParseResult {
  if (text.length > MAX_MUSICXML_TEXT_LENGTH) {
    return {
      tunes: [],
      warnings: [
        `This file is too large to be a MusicXML score (over ${MAX_MUSICXML_TEXT_LENGTH.toLocaleString('en-US')} characters).`,
      ],
    };
  }
  const read = readXml(text);
  if (!read.ok) {
    return { tunes: [], warnings: [`This file is not valid MusicXML. ${read.error}`] };
  }
  let root = read.root;
  if (root.name === 'score-timewise') root = timewiseToPartwise(root);
  if (root.name !== 'score-partwise') return { tunes: [], warnings: [NOT_MUSICXML] };

  const diagnostics = new Diagnostics();

  // Names from the part list.
  const partNames = new Map<string, string>();
  const partList = firstChild(root, 'part-list');
  if (partList) {
    for (const scorePart of childrenNamed(partList, 'score-part')) {
      const id = scorePart.attributes.id;
      const name = childText(scorePart, 'part-name');
      if (id !== undefined && name !== undefined) partNames.set(id, name);
    }
  }

  const partElements = childrenNamed(root, 'part');
  if (partElements.length === 0) {
    return { tunes: [], warnings: ['This MusicXML file has no <part> with music in it.'] };
  }
  if (partElements.length > MAX_PARTS) {
    diagnostics.warn(
      `This file has ${partElements.length} parts; only the first ${MAX_PARTS} are read.`,
    );
  }

  const rawParts: RawPart[] = partElements.slice(0, MAX_PARTS).map((part, n) => {
    const id = part.attributes.id ?? `P${n + 1}`;
    return readPart(part, id, partNames.get(id), diagnostics);
  });

  // A part with no tempo of its own takes the first part's (tempo is a property of the score).
  const donor = rawParts.find((part) =>
    part.measures.some((measure) => measure.items.some((item) => item.kind === 'tempo')),
  );
  if (donor) {
    for (const part of rawParts) {
      if (part === donor) continue;
      const hasTempo = part.measures.some((measure) =>
        measure.items.some((item) => item.kind === 'tempo'),
      );
      if (hasTempo) continue;
      donor.measures.forEach((measure, index) => {
        const target = part.measures[index];
        if (!target) return;
        for (const item of measure.items) if (item.kind === 'tempo') target.items.push(item);
      });
    }
  }

  const builds = rawParts.map((part) => buildVoice(part, diagnostics));
  let voices = builds.filter((b) => b.voice.notes.length > 0);
  if (voices.length === 0) voices = [builds[0]!];

  // Counted-up warnings.
  const counted: Array<[string, (n: number) => string]> = [
    [
      'grace note',
      (n) => `${plural(n, 'grace note')} skipped (grace notes take no time and are not practiced).`,
    ],
    [
      'cue note',
      (n) => `${plural(n, 'cue note')} treated as silence (cue notes are not practiced).`,
    ],
    [
      'unpitched note',
      (n) => `${plural(n, 'unpitched note')} treated as silence (percussion notes have no pitch).`,
    ],
    [
      'unreadable pitch',
      (n) => `${plural(n, 'note')} had a pitch that could not be read and was treated as silence.`,
    ],
    [
      'microtonal alter',
      (n) =>
        `${plural(n, 'microtonal accidental')} (quarter tones) rounded to the nearest semitone.`,
    ],
    [
      'chord',
      (n) =>
        `${plural(n, 'chord')}/double-stop${n === 1 ? '' : 's'} found; only the top note of each is practiced.`,
    ],
    ['zero-length note', (n) => `${plural(n, 'note')} with no length skipped.`],
    [
      'filled gap',
      () =>
        'Some time in a part is not filled by the practiced voice (a <forward>, or a voice that skips measures); it is treated as silence.',
    ],
    ['mid-measure barline', (n) => `${plural(n, 'bar line')} in the middle of a measure ignored.`],
  ];
  for (const [key, message] of counted) {
    const n = diagnostics.countOf(key);
    if (n > 0) diagnostics.warn(message(n));
  }
  if (voices.length > 1) {
    const labels = voices.map((b) =>
      b.voice.name ? `${b.voice.id} (${b.voice.name})` : b.voice.id,
    );
    diagnostics.warn(
      `This piece has ${voices.length} parts (${labels.join(', ')}); the first one (${voices[0]!.voice.id}) is used for practice.`,
    );
  }
  if (builds.every((b) => b.voice.notes.length === 0)) {
    diagnostics.warn('This MusicXML file has no notes to practice.');
  }

  const lead = voices[0]!;
  const meter = lead.meterAtStart;
  const unitNoteLength = meter === undefined || meter.barLengthWhole >= 0.75 ? 1 / 8 : 1 / 16;
  const identification = firstChild(root, 'identification');
  const composer =
    (identification
      ? childrenNamed(identification, 'creator')
          .filter((creator) => creator.attributes.type === 'composer')
          .map((creator) => creator.text.trim())
          .find((name) => name !== '')
      : undefined) ?? creditText(root, 'composer');
  const work = firstChild(root, 'work');
  const title =
    (work ? childText(work, 'work-title') : undefined) ??
    childText(root, 'movement-title') ??
    creditText(root, 'title') ??
    '';

  const tune: AbcTune = {
    index: 0,
    referenceNumber: undefined,
    title,
    composer,
    key: lead.keyText,
    meter,
    tempo: lead.tempoAtStart,
    unitNoteLength,
    voices: voices.map((b) => b.voice),
    warnings: diagnostics.messages,
  };
  return { tunes: [tune], warnings: [] };
}
