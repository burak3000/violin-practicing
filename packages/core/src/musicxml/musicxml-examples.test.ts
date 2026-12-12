import { readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAbc } from '../abc/abc-parser.js';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import { layoutScore, primitiveBounds } from '../notation/score-layout.js';
import { buildPlayAlongPlan } from '../play-along/play-along-plan.js';
import { parseSheetMusic } from '../sheet-music/parse-sheet-music.js';
import { compareVoices } from './test-support/equivalence.js';

/**
 * Every file in `musicxml-music/` (the example library at the repo root) goes through the single
 * entry point `parseSheetMusic`, exactly as the apps do, and must: read with no warnings, equal the
 * parse of its source ABC file in `abc-music/`, be practicable, have a play-along plan, and draw
 * every bar. Paths use `fileURLToPath` (not `URL.pathname`, which breaks on Windows).
 */
const EXAMPLES_DIR = fileURLToPath(new URL('../../../../musicxml-music/', import.meta.url));
const ABC_DIR = fileURLToPath(new URL('../../../../abc-music/', import.meta.url));

function filesUnder(dir: string, extensions: readonly string[]): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((entry) => extensions.includes(extname(entry).toLowerCase()))
    .map((entry) => join(dir, entry));
}

/**
 * The ABC file and tune an example comes from. A file directly in `musicxml-music/` is the first tune of
 * the ABC file with the same base name anywhere under `abc-music/`. A file in `musicxml-music/positions/<base>/`
 * named `NN-<slug>.musicxml` is tune NN of `abc-music/positions/<base>.abc` (one MusicXML file per tune).
 */
function sourceAbcFor(file: string): { path: string; tuneIndex: number } | undefined {
  const relative = file.slice(EXAMPLES_DIR.length).split(/[\\/]/);
  if (relative.length === 3 && relative[0] === 'positions') {
    const number = /^(\d+)-/.exec(relative[2]!);
    if (!number) return undefined;
    const path = join(ABC_DIR, 'positions', `${relative[1]}.abc`);
    return { path, tuneIndex: Number(number[1]) - 1 };
  }
  const name = basename(file, extname(file));
  const path = filesUnder(ABC_DIR, ['.abc']).find(
    (candidate) => basename(candidate, '.abc') === name,
  );
  return path === undefined ? undefined : { path, tuneIndex: 0 };
}

const examples = filesUnder(EXAMPLES_DIR, ['.musicxml', '.xml', '.mxl']);

describe('the musicxml-music/ example library', () => {
  it('has examples, in both plain and compressed form', () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.some((f) => f.endsWith('.musicxml'))).toBe(true);
    expect(examples.some((f) => f.endsWith('.mxl'))).toBe(true);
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
        expect(abcFile, `no abc-music/**/${basename(file, extname(file))}.abc`).toBeDefined();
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
