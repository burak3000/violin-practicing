import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parseAbc } from '../abc/abc-parser.js';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import { layoutScore, primitiveBounds } from '../notation/score-layout.js';
import { buildPlayAlongPlan } from '../play-along/play-along-plan.js';
import { parseSheetMusic } from '../sheet-music/parse-sheet-music.js';
import { compareVoices } from './test-support/equivalence.js';

/**
 * Neither the ABC example files nor the MusicXML library are kept in the repository (the owner keeps
 * both in iCloud, see the root CLAUDE.md), and no test reads iCloud. This test builds a small ABC folder
 * of its own in a temp dir (the checked-in fixture tunes, laid out like the real library: one tune in a
 * file, a folder of several tunes in one file, a subfolder, and a short waltz that also gets a `.mxl`),
 * runs the generator over it (`scripts/musicxml-fixtures.mjs library --abc <dir> --out <dir>`) and then
 * sends every file it wrote through the single entry point `parseSheetMusic`, exactly as the apps do.
 * Each must: read with no warnings, equal the parse of its source ABC tune, be practicable, have a
 * play-along plan, and draw every bar. Paths use `fileURLToPath` (not `URL.pathname`, which breaks on
 * Windows).
 */
const SCRIPT = fileURLToPath(new URL('../../scripts/musicxml-fixtures.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./test-fixtures/', import.meta.url));
const WORK_DIR = mkdtempSync(join(tmpdir(), 'musicxml-library-'));
const ABC_DIR = join(WORK_DIR, 'abc');
const EXAMPLES_DIR = join(WORK_DIR, 'musicxml');

const LITTLE_WALTZ = `X:1
T:Little Waltz
C:Test fixture
M:3/4
L:1/4
Q:1/4=90
K:G
G A B | c2 B | A G F | G3 |]
`;

function buildAbcFolder(): void {
  const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
  const put = (relativePath: string, text: string) => {
    mkdirSync(join(ABC_DIR, relativePath, '..'), { recursive: true });
    writeFileSync(join(ABC_DIR, relativePath), text);
  };
  put('scales/scale-g-major.abc', fixture('scale-g-major.abc'));
  put('arpeggios/arpeggio-g-major.abc', fixture('arpeggio-g-major.abc'));
  put('frere-jacques.abc', fixture('frere-jacques.abc'));
  put('haydn-gypsy-rondo.abc', fixture('haydn-gypsy-rondo.abc'));
  put('rests-ties-triplets.abc', fixture('rests-ties-triplets.abc'));
  put('flats-6-8-changes.abc', fixture('flats-6-8-changes.abc'));
  put('common-time-sixteenths.abc', fixture('common-time-sixteenths.abc'));
  // Two tunes in one file: the library writes a folder of `NN-<title>.musicxml` for it.
  put(
    'monti-czardas.abc',
    `${fixture('monti-czardas-molto-meno.abc').trimEnd()}\n\n${fixture('monti-czardas-finale.abc')}`,
  );
  put('little-waltz.abc', LITTLE_WALTZ);
}

buildAbcFolder();
execFileSync(process.execPath, [SCRIPT, 'library', '--abc', ABC_DIR, '--out', EXAMPLES_DIR], {
  stdio: 'pipe',
});

function filesUnder(dir: string, extensions: readonly string[]): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((entry) => extensions.includes(extname(entry).toLowerCase()))
    .map((entry) => join(dir, entry));
}

/**
 * The ABC file and tune an example comes from. The library mirrors `abc-music/`: `<dir>/<name>.musicxml`
 * (or `.mxl`) is the first tune of `abc-music/<dir>/<name>.abc`; `<dir>/<name>/NN-<title>.musicxml` is
 * tune NN (1-based) of `abc-music/<dir>/<name>.abc` (one MusicXML file per tune of a multi-tune file).
 */
function sourceAbcFor(file: string): { path: string; tuneIndex: number } | undefined {
  const relative = file.slice(EXAMPLES_DIR.length + 1).split(/[\\/]/);
  const last = relative.pop()!;
  const direct = join(ABC_DIR, ...relative, `${basename(last, extname(last))}.abc`);
  if (existsSync(direct)) return { path: direct, tuneIndex: 0 };
  const number = /^(\d+)-/.exec(last);
  if (!number || relative.length === 0) return undefined;
  const path = join(ABC_DIR, `${relative.join('/')}.abc`);
  return existsSync(path) ? { path, tuneIndex: Number(number[1]) - 1 } : undefined;
}

const examples = filesUnder(EXAMPLES_DIR, ['.musicxml', '.xml', '.mxl']);

describe('the generated MusicXML library', () => {
  afterAll(() => rmSync(WORK_DIR, { recursive: true, force: true }));

  it('has examples, in both plain and compressed form', () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.some((f) => f.endsWith('.musicxml'))).toBe(true);
    expect(examples.some((f) => f.endsWith('.mxl'))).toBe(true);
  });

  it('has a MusicXML file for every practicable tune of every ABC file', () => {
    // (The real example library has one known exception, which this folder does not contain: tune 1 of
    // monti-czardas.abc has a tie between a triplet note and a plain note, which MusicXML cannot write
    // as one exact note value, so the writer leaves it out rather than approximate it.)
    const missing: string[] = [];
    let expected = 0;
    for (const abcFile of filesUnder(ABC_DIR, ['.abc'])) {
      const relative = abcFile
        .slice(ABC_DIR.length)
        .replace(/\\/g, '/')
        .replace(/\.abc$/, '');
      const tunes = parseAbc(readFileSync(abcFile, 'utf8')).tunes.filter(
        (tune) => tune.voices[0]!.notes.length > 0,
      );
      for (const tune of tunes) {
        const slug = tune.title
          .replace(/^P\d+-\d+\s+/, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
        const target =
          tunes.length === 1
            ? `${relative}.musicxml`
            : `${relative}/${String(tune.index + 1).padStart(2, '0')}-${slug || 'tune'}.musicxml`;
        expected += 1;
        if (!existsSync(join(EXAMPLES_DIR, target))) missing.push(target);
      }
    }
    expect(expected).toBe(10);
    expect(missing).toEqual([]);
  });

  it('has a README that says no file came from a real editor', () => {
    const readme = readFileSync(join(EXAMPLES_DIR, 'README.md'), 'utf8');
    expect(readme).toMatch(/None of these files was exported by a real notation editor/);
    for (const file of examples) expect(readme).toContain(basename(file));
  });

  for (const file of examples) {
    const name = basename(file);
    describe(name, () => {
      const bytes = new Uint8Array(readFileSync(file));
      const result = parseSheetMusic({ name, bytes });

      it('reads with no warnings, as one tune', () => {
        expect(result.warnings).toEqual([]);
        expect(result.tunes).toHaveLength(1);
        expect(result.tunes[0]!.warnings).toEqual([]);
      });

      it('is the same music as its source ABC file', () => {
        const abcFile = sourceAbcFor(file);
        expect(abcFile, `no source ABC file/tune for ${file}`).toBeDefined();
        const abc = parseAbc(readFileSync(abcFile!.path, 'utf8')).tunes[abcFile!.tuneIndex]!;
        const tune = result.tunes[0]!;
        expect(compareVoices(abc.voices[0]!, tune.voices[0]!)).toEqual([]);
        expect(tune.title).toBe(abc.title);
        expect(tune.composer).toBe(abc.composer);
        expect(tune.meter?.display).toBe(abc.meter?.display);
        expect(tune.tempo).toEqual(abc.tempo);
      });

      it('can be practiced, has a play-along plan, and draws every bar inside its view box', () => {
        const built = buildAbcPracticeSequence(result.tunes[0]!);
        expect(built.status).toBe('ok');
        if (built.status !== 'ok') return;
        expect(buildAbcPracticeSequence(result.tunes[0]!).status).toBe('ok');
        expect(buildPlayAlongPlan(built.piece).totalMs).toBeGreaterThan(0);
        for (let firstBar = 0; firstBar < built.piece.barCount; firstBar += 1) {
          for (const widthSpaces of [30, 55]) {
            const layout = layoutScore(built.piece, { firstBar, widthSpaces });
            const [vx, vy, vw, vh] = layout.viewBox;
            for (const primitive of layout.primitives) {
              const [x1, y1, x2, y2] = primitiveBounds(primitive);
              expect(Number.isFinite(x1 + y1 + x2 + y2)).toBe(true);
              expect(x1).toBeGreaterThanOrEqual(vx - 1e-9);
              expect(y1).toBeGreaterThanOrEqual(vy - 1e-9);
              expect(x2).toBeLessThanOrEqual(vx + vw + 1e-9);
              expect(y2).toBeLessThanOrEqual(vy + vh + 1e-9);
            }
          }
        }
      });
    });
  }

  it('the .mxl and the .musicxml of the same piece are the same piece', () => {
    const read = (name: string) =>
      parseSheetMusic({ name, bytes: new Uint8Array(readFileSync(join(EXAMPLES_DIR, name))) });
    const plain = read('little-waltz.musicxml').tunes[0]!;
    const packed = read('little-waltz.mxl').tunes[0]!;
    expect(compareVoices(plain.voices[0]!, packed.voices[0]!)).toEqual([]);
  });
});
