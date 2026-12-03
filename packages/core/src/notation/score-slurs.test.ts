import { describe, expect, it } from 'vitest';
import { parseAbc } from '../abc/abc-parser.js';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import { layoutScore, type ScoreLayout, type ScorePrimitive } from './score-layout.js';
import { scoreLayoutToSvg } from './score-svg.js';
import { buildPiece } from './test-support/piece-builder.js';

type Path = Extract<ScorePrimitive, { kind: 'path' }>;

const slursOf = (layout: ScoreLayout): Path[] =>
  layout.primitives.filter((p): p is Path => p.kind === 'path' && p.part === 'slur');

const WIDE = { firstBar: 0, widthSpaces: 80 } as const;

/** The outer edge of a slur crescent: the first cubic Bézier of its path (`M x y C ... x y`). */
function outerCurve(d: string): readonly [number, number][] {
  const numbers = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const [x0, y0, c1x, c1y, c2x, c2y, x3, y3] = numbers as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return [
    [x0, y0],
    [c1x, c1y],
    [c2x, c2y],
    [x3, y3],
  ];
}

/** y of the outer edge at x (the control points are ordered in x, so bisect for t). */
function outerYAt(d: string, x: number): number {
  const [p0, p1, p2, p3] = outerCurve(d);
  const at = (t: number, k: 0 | 1): number => {
    const u = 1 - t;
    return (
      u * u * u * p0![k] + 3 * u * u * t * p1![k] + 3 * u * t * t * p2![k] + t * t * t * p3![k]
    );
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (at(mid, 0) < x) lo = mid;
    else hi = mid;
  }
  return at((lo + hi) / 2, 1);
}

describe('slurs in the score layout', () => {
  it('draws nothing for a piece without slurs', () => {
    const piece = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^B4:1/8');
    expect(slursOf(layoutScore(piece, WIDE))).toEqual([]);
  });

  it('draws one filled slur path with no note index, from the first to the last head', () => {
    const piece = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^D5:1/8', { slurs: [{ from: 0, to: 3 }] });
    const layout = layoutScore(piece, WIDE);
    const slurs = slursOf(layout);
    expect(slurs).toHaveLength(1);
    const slur = slurs[0]!;
    expect(slur.filled).toBe(true);
    expect(slur.noteIndex).toBeUndefined();
    const [start, , , end] = outerCurve(slur.d);
    expect(start![0]).toBeCloseTo(layout.notes[0]!.xCenter, 0);
    expect(end![0]).toBeCloseTo(layout.notes[3]!.xCenter, 0);
  });

  it('puts the slur above notes whose stems point down (the head side)', () => {
    const piece = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^D5:1/8', { slurs: [{ from: 0, to: 3 }] });
    const layout = layoutScore(piece, WIDE);
    expect(layout.notes.every((n) => !n.stemUp)).toBe(true);
    const d = slursOf(layout)[0]!.d;
    const topOfHeads = Math.min(...layout.notes.map((n) => n.y));
    const midX = (layout.notes[1]!.xCenter + layout.notes[2]!.xCenter) / 2;
    expect(outerYAt(d, midX)).toBeLessThan(topOfHeads);
  });

  it('puts the slur below notes whose stems point up', () => {
    const piece = buildPiece('G4:1/8 ^A4:1/8 ^G4:1/8 ^A4:1/8', { slurs: [{ from: 0, to: 3 }] });
    const layout = layoutScore(piece, WIDE);
    expect(layout.notes.every((n) => n.stemUp)).toBe(true);
    const d = slursOf(layout)[0]!.d;
    const bottomOfHeads = Math.max(...layout.notes.map((n) => n.y));
    const midX = (layout.notes[1]!.xCenter + layout.notes[2]!.xCenter) / 2;
    expect(outerYAt(d, midX)).toBeGreaterThan(bottomOfHeads);
  });

  it('puts a slur over mixed stem directions above the notes', () => {
    const piece = buildPiece('G4:1/4 E5:1/4', { slurs: [{ from: 0, to: 1 }] });
    const layout = layoutScore(piece, WIDE);
    expect(layout.notes[0]!.stemUp).toBe(true);
    expect(layout.notes[1]!.stemUp).toBe(false);
    const d = slursOf(layout)[0]!.d;
    const mid = (layout.notes[0]!.xCenter + layout.notes[1]!.xCenter) / 2;
    expect(outerYAt(d, mid)).toBeLessThan(Math.min(layout.notes[0]!.y, layout.notes[1]!.y));
  });

  it('arches over a high note between the ends instead of cutting through it', () => {
    // C5 D5 B5 D5 C5: the B5 in the middle is far above the ends.
    const piece = buildPiece('C5:1/8 ^D5:1/8 ^B5:1/8 ^D5:1/8 ^C5:1/8', {
      slurs: [{ from: 0, to: 4 }],
    });
    const layout = layoutScore(piece, WIDE);
    const d = slursOf(layout)[0]!.d;
    const peak = layout.notes[2]!;
    // The outer edge is above the top of the peak head (a head is one staff space tall).
    expect(outerYAt(d, peak.xCenter)).toBeLessThan(peak.y - 0.5);
  });

  it('keeps the arch low for a short slur and higher for a long one', () => {
    const height = (spec: string, to: number): number => {
      const layout = layoutScore(buildPiece(spec, { slurs: [{ from: 0, to }] }), WIDE);
      const p = slursOf(layout)[0]!;
      const [start, c1, c2, end] = outerCurve(p.d);
      // Peak of the outer edge relative to the straight line between its ends (control points sit at 4/3 of the arch).
      const chordY = (start![1] + end![1]) / 2;
      return Math.abs(((c1![1] + c2![1]) / 2 - chordY) * 0.75);
    };
    const short = height('C5:1/8 ^D5:1/8', 1);
    const long = height(
      'C5:1/16 ^D5:1/16 ^C5:1/16 ^D5:1/16 ^C5:1/16 ^D5:1/16 ^C5:1/16 ^D5:1/16',
      7,
    );
    expect(short).toBeGreaterThan(0.4);
    expect(long).toBeGreaterThan(short);
    expect(long).toBeLessThan(4.1);
  });

  it('draws a slur that crosses a bar line', () => {
    const piece = buildPiece('E5:1/4 D5:1/4 C5:1/4 D5:1/4 | E5:1/4 D5:1/4 C5:1/4 D5:1/4', {
      slurs: [{ from: 2, to: 5 }],
    });
    const layout = layoutScore(piece, WIDE);
    expect(slursOf(layout)).toHaveLength(1);
    const [start, , , end] = outerCurve(slursOf(layout)[0]!.d);
    expect(start![0]).toBeLessThan(layout.barLines[0]!.x);
    expect(end![0]).toBeGreaterThan(layout.barLines[0]!.x);
  });

  it('draws a slur that runs past the window over the notes that are shown, and skips one with a single visible note', () => {
    const piece = buildPiece(
      'E5:1/4 D5:1/4 C5:1/4 D5:1/4 | E5:1/4 D5:1/4 C5:1/4 D5:1/4 | E5:1/4 D5:1/4 C5:1/4 D5:1/4',
      {
        slurs: [
          { from: 2, to: 6 }, // starts in bar 0, ends in bar 1
          { from: 3, to: 8 }, // one note in bar 0, then runs on into bar 2
        ],
      },
    );
    const first = layoutScore(piece, { firstBar: 0, widthSpaces: 80, maxBars: 1 });
    // Bar 0 only: the first slur is cut to notes 2-3, the second has one visible note and is skipped.
    expect(slursOf(first)).toHaveLength(1);
    // Bar 2 only: the second slur ends on its first note, and the first slur is long gone.
    const third = layoutScore(piece, { firstBar: 2, widthSpaces: 80, maxBars: 1 });
    expect(slursOf(third)).toHaveLength(0);
    // Bars 1-2: both slurs are cut at the left edge and show their notes there (first: 4-6, second: 4-8).
    const middle = layoutScore(piece, { firstBar: 1, widthSpaces: 80, maxBars: 2 });
    expect(slursOf(middle)).toHaveLength(2);
  });

  it('keeps the slur inside the view box', () => {
    const piece = buildPiece('C5:1/8 ^D5:1/8 ^B6:1/8 ^D5:1/8 ^C5:1/8', {
      slurs: [{ from: 0, to: 4 }],
    });
    const layout = layoutScore(piece, WIDE);
    const d = slursOf(layout)[0]!.d;
    const ys = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number).filter((_, i) => i % 2 === 1);
    const [, minY, , height] = layout.viewBox;
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(minY - 1e-6);
    expect(Math.max(...ys)).toBeLessThanOrEqual(minY + height + 1e-6);
  });

  it('is deterministic and does not change the rest of the drawing', () => {
    const plain = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^D5:1/8');
    const slurred = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^D5:1/8', { slurs: [{ from: 0, to: 3 }] });
    const a = layoutScore(plain, WIDE);
    const b = layoutScore(slurred, WIDE);
    expect(b.primitives.filter((p) => p.part !== 'slur')).toEqual(a.primitives);
    expect(b.notes).toEqual(a.notes);
    expect(layoutScore(slurred, WIDE).primitives).toEqual(b.primitives);
  });

  it('is written to the SVG as a part named slur that belongs to no note', () => {
    const piece = buildPiece('E5:1/8 ^D5:1/8 ^C5:1/8 ^D5:1/8', { slurs: [{ from: 0, to: 3 }] });
    const svg = scoreLayoutToSvg(layoutScore(piece, WIDE), { unitPx: 10 });
    expect(svg).toContain('data-part="slur"');
    const slurTag = svg.match(/<path[^>]*data-part="slur"[^>]*>/)![0];
    expect(slurTag).not.toContain('data-note');
  });

  it('draws the slurs of a real ABC tune', () => {
    const tune = parseAbc('X:1\nT:t\nM:2/4\nL:1/16\nK:G\n(ab)(ba) (gfed) | c4 B4 |\n').tunes[0]!;
    const result = buildAbcPracticeSequence(tune, {});
    if (result.status !== 'ok') throw new Error('expected ok');
    const layout = layoutScore(result.piece, { firstBar: 0, widthSpaces: 80 });
    expect(slursOf(layout)).toHaveLength(3);
  });
});
