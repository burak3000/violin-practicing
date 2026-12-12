/**
 * Test-only helper: turns an `AbcVoice` into a list of canonical text lines so
 * two voices (one from `parseAbc`, one from `parseMusicXml` of the same music)
 * can be compared field by field, with a readable diff when they differ. Also
 * bundled by `scripts/musicxml-fixtures.mjs`, which runs the same comparison
 * over every tune in `abc-music/`. Not exported from the package.
 *
 * What is compared: every practice note (MIDI, spelling, finger), every score
 * element (start, duration, written value, bar, tuplet group shape, key, meter,
 * tempo, bar line style), the slurs, the bar count, the bar starts and the
 * pickup.
 *
 * What is deliberately *not* compared, because MusicXML cannot carry it or the
 * score layout ignores it:
 * - tuplet ids (only "same group or not" and each member's index/size);
 * - `beamedToPrevious`, except where it can matter: it is compared only for a
 *   note that follows a note directly and where both are eighth notes or
 *   shorter (a "beam" between quarter notes, or after a rest, means nothing);
 * - the voice id and name.
 */

import type { AbcVoice } from '../../abc/abc-parser.js';
import type { AbcScoreElement } from '../../abc/abc-score.js';
import { formatSpelling } from '../../notation/note-spelling.js';

function round(value: number): string {
  return (Math.round(value * 1e6) / 1e6).toString();
}

export function canonicalVoice(voice: AbcVoice): string[] {
  const lines: string[] = [];
  voice.notes.forEach((midi, index) => {
    lines.push(
      `note ${index}: midi ${midi} ${formatSpelling(voice.spellings[index]!)} finger ${voice.fingers[index] ?? '-'}`,
    );
  });

  const groupOrdinals = new Map<number, number>();
  const groupLabel = (element: Extract<AbcScoreElement, { type: 'note' | 'rest' }>): string => {
    const tuplet = element.tuplet;
    if (tuplet === undefined) return 'no tuplet';
    if (!groupOrdinals.has(tuplet.id)) groupOrdinals.set(tuplet.id, groupOrdinals.size);
    return `tuplet #${groupOrdinals.get(tuplet.id)} ${tuplet.actual}:${tuplet.normal} size ${tuplet.size} index ${tuplet.index}`;
  };

  // Key, meter and tempo changes at one position are the same thing in any order.
  let attributeRun: string[] = [];
  const flushAttributes = (): void => {
    lines.push(...attributeRun.sort());
    attributeRun = [];
  };
  let previous: AbcScoreElement | undefined;
  for (const element of voice.score.elements) {
    if (element.type !== 'key' && element.type !== 'meter' && element.type !== 'tempo') {
      flushAttributes();
    }
    switch (element.type) {
      case 'note': {
        const beamable =
          previous?.type === 'note' &&
          previous.notated < 1 / 4 - 1e-9 &&
          element.notated < 1 / 4 - 1e-9;
        lines.push(
          `NOTE ${element.noteIndex} start ${round(element.start)} dur ${round(element.duration)} written ${round(element.notated)} bar ${element.bar} ${groupLabel(element)} beam ${beamable && element.beamedToPrevious}`,
        );
        previous = element;
        break;
      }
      case 'rest':
        lines.push(
          `REST start ${round(element.start)} dur ${round(element.duration)} written ${round(element.notated)} visible ${element.visible} bar ${element.bar} ${groupLabel(element)}`,
        );
        previous = element;
        break;
      case 'bar':
        lines.push(`BAR at ${round(element.at)} ${element.style} after ${element.after}`);
        previous = undefined;
        break;
      case 'key':
        attributeRun.push(
          `KEY at ${round(element.at)} fifths ${element.fifths ?? '-'} offsets ${Object.values(element.offsets).join(',')}`,
        );
        break;
      case 'meter':
        attributeRun.push(
          `METER at ${round(element.at)} ${element.meter.display} beat ${round(element.meter.beatLengthWhole)} bar ${round(element.meter.barLengthWhole)}`,
        );
        break;
      case 'tempo':
        attributeRun.push(
          `TEMPO at ${round(element.at)} beat ${round(element.mark.beatLengthWhole)} bpm ${element.mark.bpm} text ${element.mark.text ?? '-'}`,
        );
        break;
    }
  }
  flushAttributes();
  lines.push(`slurs ${voice.score.slurs.map((s) => `${s.from}-${s.to}`).join(' ')}`);
  lines.push(
    `bars ${voice.score.barCount} pickup ${round(voice.score.pickupWhole)} total ${round(voice.score.totalWhole)} starts ${voice.score.barStartsWhole.map(round).join(' ')}`,
  );
  return lines;
}

/** The differences between two voices as readable lines; empty when they are equivalent. */
export function compareVoices(expected: AbcVoice, actual: AbcVoice): string[] {
  const a = canonicalVoice(expected);
  const b = canonicalVoice(actual);
  const differences: string[] = [];
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    if (a[i] !== b[i])
      differences.push(`line ${i}: ABC "${a[i] ?? '(none)'}" vs MusicXML "${b[i] ?? '(none)'}"`);
    if (differences.length >= 20) break;
  }
  return differences;
}
