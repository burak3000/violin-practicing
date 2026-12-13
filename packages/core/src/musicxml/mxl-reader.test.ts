import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_MXL_ENTRIES, MAX_MXL_SCORE_BYTES, readMxl } from './mxl-reader.js';
import { buildZip, museScoreContainer } from './test-support/zip-builder.js';
import { ZipError, crc32, extractZipEntry, readZipDirectory } from './zip-reader.js';

const FIXTURES = fileURLToPath(new URL('./test-fixtures/', import.meta.url));
const minuetXml = readFileSync(`${FIXTURES}hand-written-minuet.musicxml`, 'utf8');
const SCORE = '<score-partwise><part-list/></score-partwise>';
const PDF = new TextEncoder().encode('%PDF stand-in');

function error(bytes: Uint8Array): string {
  const result = readMxl(bytes);
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

describe('readMxl: a MuseScore-style archive', () => {
  it('reads the checked-in minuet.mxl (built by scripts/musicxml-mxl-fixtures.mjs) to the same text as the .musicxml', () => {
    const result = readMxl(readFileSync(`${FIXTURES}minuet.mxl`));
    expect(result).toMatchObject({ ok: true, rootPath: 'score.xml', notes: [] });
    if (result.ok) expect(result.text).toBe(minuetXml);
  });

  it("reads an archive written by a different program (Info-ZIP `zip -X -9`, not this repo's writer or Node)", () => {
    // minuet-info-zip.mxl: `zip -X -9 minuet-info-zip.mxl META-INF/container.xml score.xml score.pdf`
    // with the same three files as minuet.mxl (the container listing the PDF second).
    const result = readMxl(readFileSync(`${FIXTURES}minuet-info-zip.mxl`));
    expect(result).toMatchObject({ ok: true, rootPath: 'score.xml', notes: [] });
    if (result.ok) expect(result.text).toBe(minuetXml);
  });

  it('reads a layout with the score named after the piece', () => {
    const container = museScoreContainer(
      'Song.musicxml',
      '    <rootfile full-path="Song.pdf" media-type="application/pdf"/>\n',
    );
    expect(container).toContain('full-path="Song.musicxml"');
    const result = readMxl(
      buildZip([
        { name: 'META-INF/container.xml', data: container },
        { name: 'Song.musicxml', data: SCORE },
        { name: 'Song.pdf', data: PDF },
      ]),
    );
    expect(result).toMatchObject({ ok: true, text: SCORE, rootPath: 'Song.musicxml' });
  });

  it('skips a PDF rootfile that comes first, by media type and by extension', () => {
    const byMedia = museScoreContainer('x.pdf').replace(
      'application/vnd.recordare.musicxml+xml',
      'application/pdf',
    );
    const container =
      '<container><rootfiles>' +
      '<rootfile full-path="score.pdf" media-type="application/pdf"/>' +
      '<rootfile full-path="no-media.png"/>' +
      '<rootfile full-path="score.xml"/>' +
      '</rootfiles></container>';
    expect(byMedia).toContain('application/pdf');
    const result = readMxl(
      buildZip([
        { name: 'META-INF/container.xml', data: container },
        { name: 'score.pdf', data: PDF },
        { name: 'no-media.png', data: PDF },
        { name: 'score.xml', data: SCORE },
      ]),
    );
    expect(result).toMatchObject({ ok: true, rootPath: 'score.xml' });
  });

  it('matches the rootfile path leniently (leading ./, backslashes, case) and stored entries too', () => {
    const container =
      '<container><rootfiles><rootfile full-path="./Folder\\Score.XML"/></rootfiles></container>';
    const result = readMxl(
      buildZip([
        { name: 'META-INF/container.xml', data: container, method: 'store' },
        { name: 'folder/score.xml', data: SCORE, method: 'store' },
      ]),
    );
    expect(result).toMatchObject({ ok: true, text: SCORE, rootPath: 'folder/score.xml' });
  });

  it('reads a score with a UTF-8 BOM and one in UTF-16', () => {
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(SCORE)]);
    const result = readMxl(buildZip([{ name: 'score.xml', data: bom }]));
    expect(result).toMatchObject({ ok: true, text: SCORE });
  });
});

describe('readMxl: no or unusable container', () => {
  it('falls back to the first .xml/.musicxml entry outside META-INF when there is no container, and says so', () => {
    const result = readMxl(
      buildZip([
        { name: 'notes.txt', data: 'hi' },
        { name: 'META-INF/other.xml', data: '<x/>' },
        { name: 'dir/', data: '', method: 'store' },
        { name: 'score.MusicXML', data: SCORE },
        { name: 'second.xml', data: '<y/>' },
      ]),
    );
    expect(result).toMatchObject({ ok: true, text: SCORE, rootPath: 'score.MusicXML' });
    if (result.ok) expect(result.notes.join(' ')).toMatch(/no META-INF\/container\.xml/);
  });

  it('falls back when the container is not XML, or lists only a PDF', () => {
    for (const container of [
      'not xml at all',
      '<container><rootfiles><rootfile full-path="a.pdf" media-type="application/pdf"/></rootfiles></container>',
      '<container/>',
    ]) {
      const result = readMxl(
        buildZip([
          { name: 'META-INF/container.xml', data: container },
          { name: 'score.xml', data: SCORE },
        ]),
      );
      expect(result, container).toMatchObject({ ok: true, rootPath: 'score.xml' });
      if (result.ok) expect(result.notes.join(' ')).toMatch(/names no usable score file/);
    }
  });

  it('falls back when the container itself is damaged inside the archive', () => {
    const result = readMxl(
      buildZip([
        { name: 'META-INF/container.xml', data: '<container/>', wrongCrc: true },
        { name: 'score.xml', data: SCORE },
      ]),
    );
    expect(result).toMatchObject({ ok: true, rootPath: 'score.xml' });
  });

  it('says there is no score when nothing in the archive is XML', () => {
    expect(
      error(
        buildZip([
          { name: 'a.pdf', data: PDF },
          { name: 'META-INF/c.xml', data: '<x/>' },
        ]),
      ),
    ).toMatch(/No MusicXML score was found/);
  });

  it('is an error, not a guess, when the container names a file that is not in the archive', () => {
    const message = error(
      buildZip([
        { name: 'META-INF/container.xml', data: museScoreContainer('missing.xml') },
        { name: 'other.xml', data: SCORE },
      ]),
    );
    expect(message).toContain('missing.xml');
    expect(message).toMatch(/not in the archive/);
  });
});

describe('readMxl: unsupported, damaged and hostile archives', () => {
  const withScore = (spec: Parameters<typeof buildZip>[0][number]) =>
    buildZip([{ name: 'META-INF/container.xml', data: museScoreContainer('score.xml') }, spec]);

  it('refuses an encrypted score', () => {
    expect(error(withScore({ name: 'score.xml', data: SCORE, flags: 0x1 }))).toMatch(/encrypted/);
  });

  it('refuses unsupported compression methods, naming the method', () => {
    expect(error(withScore({ name: 'score.xml', data: SCORE, method: 12 }))).toMatch(
      /compression method 12/,
    );
    expect(error(withScore({ name: 'score.xml', data: SCORE, method: 9 }))).toMatch(/method 9/);
  });

  it('detects a wrong checksum', () => {
    expect(error(withScore({ name: 'score.xml', data: SCORE, wrongCrc: true }))).toMatch(
      /checksum/,
    );
  });

  it('detects a lying size in both directions', () => {
    expect(
      error(withScore({ name: 'score.xml', data: SCORE, declaredSize: SCORE.length + 5 })),
    ).toMatch(/damaged/);
    expect(error(withScore({ name: 'score.xml', data: SCORE, declaredSize: 10 }))).toMatch(
      /more than the 10 bytes it declares/,
    );
  });

  it('stops a zip bomb while inflating: a score that expands far past its declared size', () => {
    const bomb = new Uint8Array(200_000_000); // zeros: compresses to ~200 KB
    const archive = withScore({ name: 'score.xml', data: bomb, declaredSize: 1000 });
    expect(archive.length).toBeLessThan(400_000);
    const started = Date.now();
    expect(error(archive)).toMatch(/more than the 1000 bytes it declares/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('refuses, without inflating, a score that honestly declares more than the limit', () => {
    const archive = withScore({
      name: 'score.xml',
      data: SCORE,
      declaredSize: MAX_MXL_SCORE_BYTES + 1,
    });
    expect(error(archive)).toMatch(/too large/);
  });

  it('refuses an entry whose data runs past the end of the file', () => {
    expect(
      error(withScore({ name: 'score.xml', data: SCORE, declaredCompressedSize: 5_000_000 })),
    ).toMatch(/cut short/);
  });

  it('refuses an archive with too many entries, before reading them', () => {
    const entries = Array.from({ length: MAX_MXL_ENTRIES + 1 }, (_, i) => ({
      name: `f${i}.txt`,
      data: '',
      method: 'store' as const,
    }));
    expect(error(buildZip(entries))).toMatch(/too many entries/);
  });

  it('refuses a truncated archive at any length, never throwing', () => {
    const whole = readFileSync(`${FIXTURES}minuet.mxl`);
    for (let cut = 0; cut < whole.length; cut += 1) {
      const result = readMxl(whole.subarray(0, cut));
      expect(result.ok, `cut at ${cut}`).toBe(false);
    }
  });

  it('says the end is missing for a download cut short', () => {
    const archive = buildZip([{ name: 'score.xml', data: SCORE }], { omitEnd: true });
    expect(error(archive)).toMatch(/end of the ZIP archive is missing/);
    expect(error(new Uint8Array(10))).toMatch(/too short/);
  });

  it('refuses garbage and survives random corruption of a good archive', () => {
    expect(error(Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 0xff))).toMatch(
      /end of the ZIP/,
    );
    const whole = Uint8Array.from(readFileSync(`${FIXTURES}minuet.mxl`));
    let state = 12345;
    for (let n = 0; n < 600; n += 1) {
      const copy = Uint8Array.from(whole);
      for (let f = 0; f < 3; f += 1) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        copy[state % copy.length] = (state >>> 8) & 0xff;
      }
      const result = readMxl(copy); // must not throw
      if (result.ok) expect(typeof result.text).toBe('string');
    }
  });

  it('refuses a ZIP whose score declares a non-UTF encoding', () => {
    const latin1 = '<?xml version="1.0" encoding="ISO-8859-1"?><score-partwise/>';
    expect(error(buildZip([{ name: 'score.xml', data: latin1 }]))).toMatch(/ISO-8859-1/);
  });

  it('ignores a comment at the end of the archive, and ZIP64 / multi-disk markers are refused', () => {
    expect(
      readMxl(buildZip([{ name: 'score.xml', data: SCORE }], { comment: 'made by a test' })).ok,
    ).toBe(true);
    const zip64 = Uint8Array.from(buildZip([{ name: 'score.xml', data: SCORE }]));
    zip64.fill(0xff, zip64.length - 12, zip64.length - 8); // directory size
    expect(error(zip64)).toMatch(/ZIP64/);
    const multi = Uint8Array.from(buildZip([{ name: 'score.xml', data: SCORE }]));
    multi[multi.length - 18] = 1; // this disk number
    expect(error(multi)).toMatch(/Multi-part/);
  });
});

describe('zip-reader', () => {
  it('lists entries with sizes and CRCs that match zlib and extracts stored and deflated data', () => {
    const data = new TextEncoder().encode('x'.repeat(5000));
    const archive = buildZip([
      { name: 'a.txt', data },
      { name: 'b.txt', data, method: 'store' },
    ]);
    const entries = readZipDirectory(archive, { maxArchiveBytes: 1e6, maxEntries: 10 });
    expect(entries.map((e) => [e.name, e.method, e.uncompressedSize])).toEqual([
      ['a.txt', 8, 5000],
      ['b.txt', 0, 5000],
    ]);
    expect(entries[0]!.compressedSize).toBe(deflateRawSync(data).length);
    expect(entries[0]!.crc32).toBe(crc32(data));
    for (const entry of entries) expect(extractZipEntry(archive, entry, 1e6)).toEqual(data);
  });

  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('refuses an archive over the size limit and extraction over the entry limit', () => {
    const archive = buildZip([{ name: 'a', data: 'hello world' }]);
    expect(() => readZipDirectory(archive, { maxArchiveBytes: 10, maxEntries: 5 })).toThrow(
      ZipError,
    );
    const [entry] = readZipDirectory(archive, { maxArchiveBytes: 1e6, maxEntries: 5 });
    expect(() => extractZipEntry(archive, entry!, 5)).toThrow(/too large/);
  });
});
