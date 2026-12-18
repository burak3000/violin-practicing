#!/usr/bin/env node
/**
 * Builds MusicXML test fixtures from ABC, and cross-checks the MusicXML parser
 * against the ABC parser.
 *
 * Neither the ABC files nor the MusicXML library are kept in this repository: both live in the
 * owner's iCloud Drive, in `keman/abc-music` and `keman/musicxml-music` (see the root CLAUDE.md).
 * Every command that needs them looks there by default (Windows: `%USERPROFILE%\iCloudDrive\keman`;
 * macOS: `~/Library/Mobile Documents/com~apple~CloudDocs/keman`) and takes a flag to read or write
 * somewhere else; the tests build their own small ABC folder in a temp dir and never touch iCloud.
 *
 *   node scripts/musicxml-fixtures.mjs write [--abc <dir>]
 *       Regenerates the fixture pairs in src/musicxml/test-fixtures/ (`<name>.abc` +
 *       `<name>.musicxml`). Run it from packages/core after changing the list below. Some
 *       fixtures are cut from real example files, read from --abc (default keman/abc-music).
 *
 *   node scripts/musicxml-fixtures.mjs library [--abc <dir>] [--out <dir>]
 *       Writes the MusicXML library: one MusicXML file per tune of every `.abc` file under
 *       --abc (default keman/abc-music), mirroring its folders (see writeLibrary and the
 *       library's README) and a README.md. Each is read back and compared with the ABC parse before it
 *       is written. The library goes to --out <dir>, by default keman/musicxml-music.
 *
 *   node scripts/musicxml-fixtures.mjs check [--files <dir>]
 *       For every tune of every `.abc` file under --files (default keman/abc-music): parse it
 *       with `parseAbc`, write it as MusicXML, parse that with `parseMusicXml`, and print every
 *       difference (see src/musicxml/test-support/equivalence.ts for what is
 *       compared). Exit status is non-zero if anything differs. Not part of the test
 *       suite (it is slow-ish and reads the whole example library).
 *
 * ## The script is not the judge
 *
 * The MusicXML here is written *from the ABC parser's output*, so a test that only
 * compares the two parsers would agree with itself if both shared a misreading of
 * the format. That is why the parser's own tests (`musicxml-parser.test.ts`) also
 * use hand-written MusicXML whose expected values are worked out from the MusicXML
 * specification, and why `hand-checked.musicxml` there is written by hand, not here.
 * What this script *does* prove is that nothing is lost between the app's score
 * contract and MusicXML and back, over the real example pieces.
 *
 * The writer follows the MusicXML 4.0 element order, splits notes at bar lines and
 * into representable note values with ties (the reader merges them back), and
 * writes tuplets with `<time-modification>` plus `<tuplet>` start/stop marks.
 */

import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = resolve(fileURLToPath(import.meta.url), '..');
const repoRoot = resolve(here, '../../..');
const coreRoot = resolve(here, '..');
const fixtureDir = join(coreRoot, 'src/musicxml/test-fixtures');
const EPS = 1e-9;

// --- Bundle the TypeScript the script needs ---------------------------------------------

const esbuildPath = createRequire(join(repoRoot, 'package.json')).resolve('esbuild');
const { build } = await import(pathToFileURL(esbuildPath).href);
const outDir = mkdtempSync(join(tmpdir(), 'musicxml-fixtures-'));
await build({
  entryPoints: {
    abc: join(coreRoot, 'src/abc/abc-parser.ts'),
    musicxml: join(coreRoot, 'src/musicxml/musicxml-parser.ts'),
    equivalence: join(coreRoot, 'src/musicxml/test-support/equivalence.ts'),
    zip: join(coreRoot, 'src/musicxml/test-support/zip-builder.ts'),
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outdir: outDir,
  logLevel: 'error',
});
const requireBundle = createRequire(import.meta.url);
const { parseAbc } = requireBundle(join(outDir, 'abc.js'));
const { parseMusicXml } = requireBundle(join(outDir, 'musicxml.js'));
const { compareVoices } = requireBundle(join(outDir, 'equivalence.js'));
const { buildZip, museScoreContainer } = requireBundle(join(outDir, 'zip.js'));

// --- Note values ---------------------------------------------------------------------------

const TYPES = [
  ['maxima', 8],
  ['long', 4],
  ['breve', 2],
  ['whole', 1],
  ['half', 1 / 2],
  ['quarter', 1 / 4],
  ['eighth', 1 / 8],
  ['16th', 1 / 16],
  ['32nd', 1 / 32],
  ['64th', 1 / 64],
  ['128th', 1 / 128],
];

/** Every value one note head can show (no dot, one dot, two dots), longest first, with its type word and dot count. */
const REPRESENTABLE = TYPES.flatMap(([word, base]) =>
  [0, 1, 2].map((dots) => ({ word, dots, value: base * (2 - 2 ** -dots) })),
).sort((a, b) => b.value - a.value);

function representable(value) {
  return REPRESENTABLE.find((r) => Math.abs(r.value - value) <= 1e-9);
}

/** Cuts `value` into the fewest representable note values, longest first. */
function splitValue(value) {
  const parts = [];
  let remaining = value;
  for (let guard = 0; remaining > EPS && guard < 64; guard += 1) {
    const next = REPRESENTABLE.find((r) => r.value <= remaining + EPS);
    if (!next) throw new Error(`cannot write ${value} as note values`);
    parts.push(next);
    remaining -= next.value;
  }
  if (remaining > 1e-6) throw new Error(`cannot write ${value} as note values`);
  return parts;
}

// --- ABC -> MusicXML ----------------------------------------------------------------------------

const escapeXml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function tempoXml(mark) {
  const beat = representable(mark.beatLengthWhole);
  const quarterBpm = mark.bpm * mark.beatLengthWhole * 4;
  let xml = '    <direction placement="above">\n';
  if (mark.text) {
    xml += `      <direction-type><words>${escapeXml(mark.text)}</words></direction-type>\n`;
  }
  if (beat) {
    xml +=
      `      <direction-type><metronome><beat-unit>${beat.word}</beat-unit>` +
      '<beat-unit-dot/>'.repeat(beat.dots) +
      `<per-minute>${mark.bpm}</per-minute></metronome></direction-type>\n`;
  }
  xml += `      <sound tempo="${Math.round(quarterBpm * 1e6) / 1e6}"/>\n    </direction>\n`;
  return xml;
}

function keyFifths(element) {
  if (element.fifths === undefined) throw new Error('only standard key signatures can be written');
  return element.fifths;
}

/** One tune's first voice as a MusicXML `score-partwise` document. */
function toMusicXml(tune, options = {}) {
  const voice = tune.voices[0];
  const score = voice.score;
  const elements = score.elements;
  const barStarts = score.barStartsWhole;
  const barCount = score.barCount;
  const barEnd = (b) => (b + 1 < barCount ? barStarts[b + 1] : score.totalWhole);
  const barOfPosition = (at) => {
    for (let b = barCount - 1; b >= 0; b -= 1) if (at >= barStarts[b] - EPS) return b;
    return 0;
  };

  // Closing bar line of each bar, and the leading one.
  const closing = new Map();
  let leading;
  for (const element of elements) {
    if (element.type !== 'bar') continue;
    if (element.after < 0) leading = element.style;
    else closing.set(element.after, element.style);
  }

  // Split every note and rest into per-bar, representable pieces.
  const pieces = []; // { bar, start, duration, written, word, dots, element, first, last, partOfNote }
  for (const element of elements) {
    if (element.type !== 'note' && element.type !== 'rest') continue;
    const isNote = element.type === 'note';
    const scale = element.tuplet ? element.tuplet.normal / element.tuplet.actual : 1;
    let start = element.start;
    let remainingDuration = element.duration;
    const list = [];
    while (remainingDuration > EPS) {
      const bar = barOfPosition(start + EPS);
      const room = barEnd(bar) - start;
      const take = Math.min(remainingDuration, room);
      if (element.tuplet && take < element.duration - EPS) {
        throw new Error('a tuplet member crossing a bar line cannot be written');
      }
      for (const part of splitValue(take / scale)) {
        const duration = part.value * scale;
        list.push({ bar: barOfPosition(start + EPS), start, duration, part, element, isNote });
        start += duration;
      }
      remainingDuration -= take;
    }
    list.forEach((p, i) => {
      p.first = i === 0;
      p.last = i === list.length - 1;
      p.tiedToNext = !p.last;
      p.tiedFromPrevious = i > 0;
    });
    pieces.push(...list);
  }

  // Divisions: the smallest number of ticks per quarter note that makes every duration whole.
  let divisions = 1;
  const allDurations = pieces.map((p) => p.duration);
  while (
    divisions < 100000 &&
    !allDurations.every((d) => Math.abs(d * 4 * divisions - Math.round(d * 4 * divisions)) < 1e-6)
  ) {
    divisions += 1;
  }
  const ticks = (whole) => Math.round(whole * 4 * divisions);

  // Slur numbers: the lowest free one when a slur starts.
  const slurStart = new Map(); // note index -> [number]
  const slurStop = new Map(); // note index -> [number]
  const active = new Map(); // slur object -> number
  const sorted = [...score.slurs].sort((a, b) => a.from - b.from);
  const stopsAt = new Map();
  for (const s of sorted) stopsAt.set(s.to, [...(stopsAt.get(s.to) ?? []), s]);
  for (let i = 0; i < voice.notes.length; i += 1) {
    for (const s of stopsAt.get(i) ?? []) {
      slurStop.set(i, [...(slurStop.get(i) ?? []), active.get(s)]);
      active.delete(s);
    }
    for (const s of sorted.filter((slur) => slur.from === i)) {
      const used = new Set(active.values());
      let number = 1;
      while (used.has(number)) number += 1;
      active.set(s, number);
      slurStart.set(i, [...(slurStart.get(i) ?? []), number]);
    }
  }

  // Attribute elements by bar (all must sit at a bar start; the header ones are at 0).
  const attributesByBar = new Map();
  for (const element of elements) {
    if (element.type !== 'key' && element.type !== 'meter' && element.type !== 'tempo') continue;
    if (element.at >= score.totalWhole - EPS && element.at > 0) continue;
    const bar = barOfPosition(element.at + EPS);
    if (Math.abs(element.at - barStarts[bar]) > EPS) {
      throw new Error('a key, meter or tempo change inside a bar cannot be written');
    }
    attributesByBar.set(bar, [...(attributesByBar.get(bar) ?? []), element]);
  }

  const measures = [];
  for (let bar = 0; bar < barCount; bar += 1) {
    const barPieces = pieces.filter((p) => p.bar === bar);
    let xml = `  <measure number="${bar + 1}"${bar === 0 && score.pickupWhole > 0 ? ' implicit="yes"' : ''}>\n`;

    // Left bar line: a repeat sign opening this bar.
    const before = bar === 0 ? leading : closing.get(bar - 1);
    if (before === 'repeat-start' || before === 'repeat-both') {
      xml +=
        '    <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>\n';
    }

    // Attributes and tempo.
    const items = attributesByBar.get(bar) ?? [];
    const key = items.filter((i) => i.type === 'key').pop();
    const meter = items.filter((i) => i.type === 'meter').pop();
    if (bar === 0 || key || meter) {
      xml += '    <attributes>\n';
      if (bar === 0) xml += `      <divisions>${divisions}</divisions>\n`;
      if (key) xml += `      <key><fifths>${keyFifths(key)}</fifths></key>\n`;
      if (meter) {
        const m = meter.meter;
        const symbol = m.symbol ? ` symbol="${m.symbol}"` : '';
        xml += `      <time${symbol}><beats>${m.numerator}</beats><beat-type>${m.denominator}</beat-type></time>\n`;
      }
      xml += '    </attributes>\n';
    }
    for (const item of items) if (item.type === 'tempo') xml += tempoXml(item.mark);

    // The notes and rests.
    barPieces.forEach((p, n) => {
      const previous = barPieces[n - 1];
      const next = barPieces[n + 1];
      const element = p.element;
      // An eighth-note value or shorter, dotted or not, has a flag and so can be beamed (a dotted quarter cannot).
      const small = (q) => q && q.isNote && q.part.value < 1 / 4 - EPS;
      const beamedNext =
        p.isNote && small(p) && next && next.first && small(next) && next.element.beamedToPrevious;
      const beamedPrev =
        p.isNote && p.first && element.beamedToPrevious && small(p) && previous && small(previous);
      const beam =
        beamedPrev && beamedNext
          ? 'continue'
          : beamedPrev
            ? 'end'
            : beamedNext
              ? 'begin'
              : undefined;

      const hidden = !p.isNote && !element.visible ? ' print-object="no"' : '';
      xml += `    <note${hidden}>\n`;
      if (p.isNote) {
        const s = voice.spellings[element.noteIndex];
        xml += `      <pitch><step>${s.letter}</step>${s.accidental !== 0 ? `<alter>${s.accidental}</alter>` : ''}<octave>${s.octave}</octave></pitch>\n`;
      } else {
        xml += '      <rest/>\n';
      }
      xml += `      <duration>${ticks(p.duration)}</duration>\n`;
      if (p.isNote && p.tiedFromPrevious) xml += '      <tie type="stop"/>\n';
      if (p.isNote && p.tiedToNext) xml += '      <tie type="start"/>\n';
      xml += '      <voice>1</voice>\n';
      xml += `      <type>${p.part.word}</type>\n`;
      xml += '      <dot/>\n'.repeat(p.part.dots);
      if (element.tuplet) {
        xml += `      <time-modification><actual-notes>${element.tuplet.actual}</actual-notes><normal-notes>${element.tuplet.normal}</normal-notes></time-modification>\n`;
      }
      if (beam) xml += `      <beam number="1">${beam}</beam>\n`;

      let notations = '';
      if (p.isNote && p.tiedFromPrevious) notations += '        <tied type="stop"/>\n';
      if (p.isNote && p.tiedToNext) notations += '        <tied type="start"/>\n';
      if (p.isNote && p.last) {
        for (const number of slurStop.get(element.noteIndex) ?? []) {
          notations += `        <slur type="stop" number="${number}"/>\n`;
        }
      }
      if (p.isNote && p.first) {
        for (const number of slurStart.get(element.noteIndex) ?? []) {
          notations += `        <slur type="start" number="${number}"/>\n`;
        }
      }
      if (element.tuplet && p.first && element.tuplet.index === 0) {
        notations += '        <tuplet type="start" number="1" bracket="yes"/>\n';
      }
      if (element.tuplet && p.last && element.tuplet.index === element.tuplet.size - 1) {
        notations += '        <tuplet type="stop" number="1"/>\n';
      }
      if (p.isNote && p.first && voice.fingers[element.noteIndex] !== undefined) {
        notations += `        <technical><fingering>${voice.fingers[element.noteIndex]}</fingering></technical>\n`;
      }
      if (notations) xml += `      <notations>\n${notations}      </notations>\n`;
      xml += '    </note>\n';
    });

    // Right bar line.
    const after = closing.get(bar);
    const isLast = bar === barCount - 1;
    if (after === 'repeat-end' || after === 'repeat-both') {
      xml +=
        '    <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>\n';
    } else if (after === 'final') {
      xml += '    <barline location="right"><bar-style>light-heavy</bar-style></barline>\n';
    } else if (after === 'double') {
      xml += '    <barline location="right"><bar-style>light-light</bar-style></barline>\n';
    } else if (after !== undefined && isLast) {
      xml += '    <barline location="right"><bar-style>regular</bar-style></barline>\n';
    }
    xml += '  </measure>\n';
    measures.push(xml);
  }

  const title = tune.title
    ? `  <work><work-title>${escapeXml(tune.title)}</work-title></work>\n`
    : '';
  const composer = tune.composer
    ? `  <identification><creator type="composer">${escapeXml(tune.composer)}</creator></identification>\n`
    : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
    (options.comment ? `<!--\n${options.comment}\n-->\n` : '') +
    '<score-partwise version="4.0">\n' +
    title +
    composer +
    '  <part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>\n' +
    '  <part id="P1">\n' +
    measures.join('') +
    '  </part>\n' +
    '</score-partwise>\n'
  );
}

// --- The fixture list -----------------------------------------------------------------------------

const INLINE = {
  'rests-ties-triplets': `X:1
T:Rests, ties and triplets
C:Self-made
M:4/4
L:1/8
Q:"Moderato" 1/4=88
K:D
% pickup, then rests, a tie over a bar line, triplets, a dotted rhythm, accidentals and a slur
!0!A,2 | !1!D2 (!2!F2 !3!A2) z2 | (3!1!A!2!B!3!c d4 z2 !1!d2- | !1!d4 !2!^c2 (!3!e2 | !4!f2) =c2 A>B c2 |
z4 !1!D!2!E!3!F!1!G | (3:2:3ABA G2 F2 z4 | [DFA]2 ^d2 e2 !4!_e2 | D8 |]
`,
  'flats-6-8-changes': `X:1
T:Flats, compound time and changes
M:6/8
L:1/8
Q:3/8=60
K:F
% pickup, repeat signs, a double bar, a meter and a key change
c | |: f2 g a2 f | B3 c2 d :| e2 c _B2 A | G3- G2 z ||
M:3/4
K:G
G2 A B2 c | d2 e g2 f | e4 d2 :|
M:2/2
K:Bb
B,4 D4 | F4 _E2 D2 | B,8 |]
`,
  'common-time-sixteenths': `X:1
T:Common and cut time
M:C
L:1/16
Q:1/4=72
K:C
CDEF GABc c2 B2 A2 G2 | (3CDE (3FGA B4 c4 | C2z2 E2z2 G4 |
M:C|
L:1/8
c2 B2 A2 G2 | F2 E2 D4 | C8 |]
`,
};

function extractTune(text, wanted) {
  const chunks = text.split(/^(?=X:)/m).filter((chunk) => /^X:/.test(chunk));
  return chunks[wanted].trimEnd() + '\n';
}

/** Fixtures cut from the example files: [fixture name, path under the ABC folder, tune index]. */
const FROM_FILES = [
  ['scale-g-major', 'scales/g-major-scale-2-octaves.abc'],
  ['arpeggio-g-major', 'arpeggios/01_g-major-arpeggio.abc'],
  ['frere-jacques', 'frere-jacques.abc'],
  ['haydn-gypsy-rondo', 'haydn-gypsy-rondo.abc'],
  ['monti-czardas-molto-meno', 'monti-czardas.abc', 2],
  ['monti-czardas-finale', 'monti-czardas.abc', 5],
];

function fixtureSources(abcRoot) {
  const sources = Object.entries(INLINE).map(([name, abc]) => [name, abc]);
  for (const [name, path, tuneIndex] of FROM_FILES) {
    const text = readFileSync(join(abcRoot, path), 'utf8');
    sources.push([name, tuneIndex === undefined ? text : extractTune(text, tuneIndex)]);
  }
  return sources;
}

// --- Commands ---------------------------------------------------------------------------------------

function listAbcFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .filter((entry) => entry.endsWith('.abc'))
    .map((entry) => join(dir, entry));
}

function checkTune(label, tune) {
  const voice = tune.voices[0];
  if (voice.notes.length === 0) return undefined;
  let xml;
  try {
    xml = toMusicXml(tune);
  } catch (error) {
    return `${label}: not written (${error.message})`;
  }
  const result = parseMusicXml(xml);
  const read = result.tunes[0];
  if (!read) return `${label}: MusicXML not read: ${result.warnings.join(' ')}`;
  const differences = compareVoices(voice, read.voices[0]);
  const relevantWarnings = read.warnings.filter((w) => !/chord|voices/.test(w));
  const lines = [...differences];
  if (relevantWarnings.length > 0) lines.push(`warnings: ${relevantWarnings.join(' | ')}`);
  return lines.length > 0 ? `${label}:\n  ${lines.join('\n  ')}` : undefined;
}

// --- The MusicXML library (kept in iCloud, not in the repo) ------------------------------------------

/** ABC files (paths under the ABC folder) that also get a compressed `.mxl` next to their `.musicxml`. */
const ALSO_COMPRESSED = new Set(['little-waltz.abc']);

function slugOf(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The owner's `keman` folder in iCloud Drive (see the repo's CLAUDE.md): Windows keeps iCloud Drive at
 * `~/iCloudDrive`, macOS at `~/Library/Mobile Documents/com~apple~CloudDocs`. Undefined when neither exists.
 */
function icloudKemanFolder() {
  return [
    join(homedir(), 'iCloudDrive', 'keman'),
    join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'keman'),
  ].find((folder) => existsSync(folder));
}

/** A folder inside `keman`, or exit with a message (no silent fallback to the repository or another folder). */
function icloudFolderOrExit(name, flag) {
  const keman = icloudKemanFolder();
  if (!keman) {
    console.error(
      `The iCloud Drive "keman" folder was not found (looked in ~/iCloudDrive and ~/Library/Mobile Documents/...). Pass ${flag} <dir>.`,
    );
    process.exit(1);
  }
  return join(keman, name);
}

/**
 * Writes one MusicXML file for every tune of every `.abc` file under `abcRoot`, mirroring its folders, and a
 * README.md listing them. A file with one practicable tune becomes `<same path>.musicxml`; a file with several
 * becomes a folder of the same name holding `NN-<title>.musicxml` (a MusicXML file holds one piece; NN is the
 * tune's 1-based place in the ABC file, a leading "P1-01 " style numbering in the title is dropped from the
 * name). Every tune is read back and compared with the ABC parse first; a tune that cannot be written exactly
 * is reported and left out (never written approximately). Existing files are overwritten; nothing is deleted.
 *
 * The library is **not kept in this repository**: it goes to `outRoot`, by default the owner's iCloud folder.
 * The tests run this with `--abc <temp dir> --out <temp dir>` to check the generator's output.
 */
function writeLibrary(abcRoot, outRoot) {
  const skipped = [];
  const rows = [];
  let files = 0;
  let notes = 0;
  for (const entry of readdirSync(abcRoot, { recursive: true }).sort()) {
    if (!entry.endsWith('.abc')) continue;
    const abcPath = entry.split('\\').join('/');
    const tunes = parseAbc(readFileSync(join(abcRoot, entry), 'utf8')).tunes.filter(
      (tune) => tune.voices[0].notes.length > 0,
    );
    const base = abcPath.slice(0, -'.abc'.length);
    for (const tune of tunes) {
      const target =
        tunes.length === 1
          ? `${base}.musicxml`
          : `${base}/${String(tune.index + 1).padStart(2, '0')}-${
              slugOf(tune.title.replace(/^P\d+-\d+\s+/, '')) || 'tune'
            }.musicxml`;
      const problem = checkTune(`${abcPath} #${tune.index + 1}`, tune);
      if (problem) {
        skipped.push(problem);
        continue;
      }
      const comment =
        `Generated from abc-music/${abcPath}${tunes.length === 1 ? '' : ` (tune ${tune.index + 1})`} ` +
        'by packages/core/scripts/musicxml-fixtures.mjs (library),\n' +
        'read back and compared with the ABC parser. Not exported by a notation editor.';
      const xml = toMusicXml(tune, { comment });
      mkdirSync(join(outRoot, target, '..'), { recursive: true });
      writeFileSync(join(outRoot, target), xml);
      const source =
        tunes.length === 1
          ? `\`abc-music/${abcPath}\``
          : `tune ${tune.index + 1} of \`abc-music/${abcPath}\``;
      rows.push([target, tune.title, source]);
      files += 1;
      notes += tune.voices[0].notes.length;
      if (ALSO_COMPRESSED.has(abcPath)) {
        const name = target.split('/').pop();
        const mxl = target.replace(/\.musicxml$/, '.mxl');
        const archive = buildZip([
          { name: 'META-INF/container.xml', data: museScoreContainer(name) },
          { name, data: xml },
        ]);
        writeFileSync(join(outRoot, mxl), archive);
        rows.push([mxl, tune.title, source]);
        files += 1;
      }
    }
  }
  writeFileSync(join(outRoot, 'README.md'), libraryReadme(rows, skipped));
  console.log(
    `${files} files written to ${outRoot}, ${notes} notes; ${skipped.length} tune(s) left out.`,
  );
  for (const problem of skipped) console.log(`LEFT OUT: ${problem}`);
}

function libraryReadme(rows, skipped) {
  const table = rows
    .map(([file, title, source]) => `| \`${file}\` | ${title} | ${source} |`)
    .join('\n');
  const leftOut =
    skipped.length === 0
      ? ''
      : `\n**Left out** (cannot be written as MusicXML exactly, so the generator does not write it approximately; use the ABC file):\n\n${skipped
          .map((problem) => `- ${problem.split('\n')[0]}`)
          .join('\n')}\n`;
  return `# MusicXML library

Ready-to-import MusicXML files for the **ABC Notation** tab (the tab imports ABC, MusicXML and compressed MusicXML).
This folder mirrors \`abc-music/\` (next to it): every practicable tune of every ABC file there has a MusicXML file here, with
the same notes, rhythm, bars, repeats, ties, slurs, tuplets, key, meter, tempo and finger numbers.

- A file \`abc-music/<folder>/<name>.abc\` with **one** tune becomes \`<folder>/<name>.musicxml\`.
- A file with **several** tunes becomes a folder \`<folder>/<name>/\` with one file per tune, \`NN-<title>.musicxml\`, NN being the
  tune's place in the ABC file. (A MusicXML file holds one piece. The "Tune N of M" bar of a multi-tune ABC file therefore does
  not exist for MusicXML: import the tunes one at a time.)
- \`little-waltz.mxl\` is the same waltz as a **compressed** MusicXML file (a ZIP with \`META-INF/container.xml\`), to try the
  \`.mxl\` path.

Everything here is public domain or written for the violin-practicing project.
${leftOut}
## Files

| File | Title | Same music as |
| ---- | ----- | ------------- |
${table}

## How they were made

They are **generated, not typed or exported**, by \`node packages/core/scripts/musicxml-fixtures.mjs library\` in the
violin-practicing repository, which reads every ABC file with the app's ABC parser and writes each tune as MusicXML. Before a file is
written, the script reads the MusicXML back with the app's MusicXML parser and compares it with the ABC parse, and leaves the tune
out if anything differs. This folder is the only copy: the repository does not keep the generated files (its tests generate them
into a temporary folder).

## What they are not

**None of these files was exported by a real notation editor** (MuseScore, Finale, Sibelius, Dorico, Noteflight). They follow the
MusicXML 4.0 format as this repository's writer produces it, so they prove the import path works but not that every editor's quirks
are handled. If you have a real export, try it.
`;
}

const [command, ...rest] = process.argv.slice(2);
/** The value after `flag`, or undefined when the flag is absent; exits when the flag has no value. */
function flagValue(flag) {
  const at = rest.indexOf(flag);
  if (at < 0) return undefined;
  if (!rest[at + 1]) {
    console.error(`${flag} needs a folder.`);
    process.exit(2);
  }
  return resolve(rest[at + 1]);
}

if (command === 'library') {
  const abcRoot = flagValue('--abc') ?? icloudFolderOrExit('abc-music', '--abc');
  const outRoot = flagValue('--out') ?? icloudFolderOrExit('musicxml-music', '--out');
  if (!existsSync(abcRoot)) {
    console.error(`ABC folder not found: ${abcRoot}`);
    process.exit(1);
  }
  mkdirSync(outRoot, { recursive: true });
  writeLibrary(abcRoot, outRoot);
} else if (command === 'write') {
  const abcRoot = flagValue('--abc') ?? icloudFolderOrExit('abc-music', '--abc');
  mkdirSync(fixtureDir, { recursive: true });
  for (const [name, abc] of fixtureSources(abcRoot)) {
    const tune = parseAbc(abc).tunes[0];
    writeFileSync(join(fixtureDir, `${name}.abc`), abc);
    writeFileSync(join(fixtureDir, `${name}.musicxml`), toMusicXml(tune));
    const problem = checkTune(name, tune);
    console.log(`${name}: ${tune.voices[0].notes.length} notes${problem ? `\n${problem}` : ''}`);
  }
} else if (command === 'check') {
  const dir = flagValue('--files') ?? icloudFolderOrExit('abc-music', '--files');
  let tunes = 0;
  let notes = 0;
  const problems = [];
  for (const file of listAbcFiles(dir)) {
    for (const tune of parseAbc(readFileSync(file, 'utf8')).tunes) {
      const problem = checkTune(`${file.slice(dir.length + 1)} #${tune.index + 1}`, tune);
      if (tune.voices[0].notes.length > 0) {
        tunes += 1;
        notes += tune.voices[0].notes.length;
      }
      if (problem) problems.push(problem);
    }
  }
  console.log(`${tunes} tunes, ${notes} notes compared; ${problems.length} with differences.`);
  for (const problem of problems) console.log(problem);
  process.exit(problems.length > 0 ? 1 : 0);
} else {
  console.error(
    'Usage: node scripts/musicxml-fixtures.mjs write [--abc <dir>] | library [--abc <dir>] [--out <dir>] | check [--files <dir>]',
  );
  process.exit(2);
}
