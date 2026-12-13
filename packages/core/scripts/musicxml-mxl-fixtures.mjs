#!/usr/bin/env node
/**
 * Writes `src/musicxml/test-fixtures/minuet.mxl`: the hand-written minuet
 * (`hand-written-minuet.musicxml`) packed as a compressed MusicXML file laid out
 * the way MuseScore writes one:
 *
 *   META-INF/container.xml   rootfile full-path="score.xml" (media-type musicxml+xml),
 *                            then a second rootfile for the PDF rendering
 *   score.xml                the score, DEFLATE-compressed
 *   score.pdf                a stand-in for the PDF rendering (not a real PDF)
 *   thumbnail.png            a stand-in thumbnail (stored, not a real PNG)
 *
 * Run from packages/core:  node scripts/musicxml-mxl-fixtures.mjs
 *
 * The archive is written by the test helper `src/musicxml/test-support/zip-builder.ts`
 * (bundled here with the repo's esbuild). The tests do not trust that writer
 * alone: `mxl-reader.test.ts` also reads archives made by Node's own zlib and
 * checks the container's bytes by hand.
 */

import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = resolve(fileURLToPath(import.meta.url), '..');
const repoRoot = resolve(here, '../../..');
const coreRoot = resolve(here, '..');
const fixtures = join(coreRoot, 'src/musicxml/test-fixtures');

const esbuildPath = createRequire(join(repoRoot, 'package.json')).resolve('esbuild');
const { build } = await import(pathToFileURL(esbuildPath).href);
const outDir = mkdtempSync(join(tmpdir(), 'mxl-fixtures-'));
await build({
  entryPoints: { zip: join(coreRoot, 'src/musicxml/test-support/zip-builder.ts') },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outdir: outDir,
  logLevel: 'error',
});
const { buildZip, museScoreContainer } = createRequire(import.meta.url)(join(outDir, 'zip.js'));

const score = readFileSync(join(fixtures, 'hand-written-minuet.musicxml'));
const container = museScoreContainer(
  'score.xml',
  '    <rootfile full-path="score.pdf" media-type="application/pdf"/>\n',
);
const archive = buildZip([
  { name: 'META-INF/container.xml', data: container },
  { name: 'score.xml', data: score },
  { name: 'score.pdf', data: new TextEncoder().encode('%PDF-1.4 stand-in, not a real PDF\n') },
  {
    name: 'thumbnail.png',
    data: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    method: 'store',
  },
]);
writeFileSync(join(fixtures, 'minuet.mxl'), archive);
console.log(`minuet.mxl: ${archive.length} bytes`);
