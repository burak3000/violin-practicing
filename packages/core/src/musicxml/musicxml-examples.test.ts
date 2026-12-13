import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
 * The MusicXML library is not kept in the repository (the owner keeps it in iCloud, see the root
 * CLAUDE.md). This test runs the generator (`scripts/musicxml-fixtures.mjs library --out <temp dir>`)
 * and then sends every file it wrote through the single entry point `parseSheetMusic`, exactly as the
 * apps do. Each must: read with no warnings, equal the parse of its source ABC file in `abc-music/`, be
 * practicable, have a play-along plan, and draw every bar. Paths use `fileURLToPath` (not
 * `URL.pathname`, which breaks on Windows).
 */
const SCRIPT = fileURLToPath(new URL('../../scripts/musicxml-fixtures.mjs', import.meta.url));
const EXAMPLES_DIR = mkdtempSync(join(tmpdir(), 'musicxml-library-'));
execFileSync(process.execPath, [SCRIPT, 'library', '--out', EXAMPLES_DIR], { stdio: 'pipe' });
const ABC_DIR = fileURLToPath(new URL('../../../../abc-music/', import.meta.url));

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
  afterAll(() => rmSync(EXAMPLES_DIR, { recursive: true, force: true }));

  it('has examples, in both plain and compressed form', () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.some((f) => f.endsWith('.musicxml'))).toBe(true);
    expect(examples.some((f) => f.endsWith('.mxl'))).toBe(true);
  });

  it('has a MusicXML file for every practicable tune of every ABC file (bar the known exception)', () => {
    // monti-czardas.abc tune 1 has a tie between a triplet note and a plain note, which MusicXML
    // cannot write as one exact note value; the writer leaves it out rather than approximate it.
    const knownMissing = new Set(['monti-czardas/01-czardas-monti-1-largo.musicxml']);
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
    expect(expected).toBeGreaterThan(80);
    expect(missing.filter((m) => !knownMissing.has(m))).toEqual([]);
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
