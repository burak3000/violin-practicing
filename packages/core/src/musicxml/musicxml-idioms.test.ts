import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildAbcPracticeSequence } from '../abc/abc-practice.js';
import type { AbcNoteElement, AbcRestElement, AbcScoreElement } from '../abc/abc-score.js';
import { formatSpelling } from '../notation/note-spelling.js';
import { parseMusicXml } from './musicxml-parser.js';

/**
 * What real notation programs actually write around the notes. Each fixture below imitates the
 * output of MuseScore 4, Finale, Sibelius, Dorico or Noteflight from knowledge of how they
 * write MusicXML (none is a copy of a real export). Everything must parse without throwing; the
 * idioms that touch notes, durations or bars are asserted exactly, the rest are asserted to be
 * harmless (the same notes as the plain version of the score).
 */

const DOCTYPE =
  '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">';

function doc(inner: string, head = '', partList?: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
${DOCTYPE}
<score-partwise version="4.0">
${head}
${partList ?? '<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>'}
<part id="P1">${inner}</part>
</score-partwise>`;
}

const ATTR = (extra = '', fifths = 0, time = '<beats>4</beats><beat-type>4</beat-type>') =>
  `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths></key><time>${time}</time>${extra}</attributes>`;

const note = (step: string, octave: number, duration: number, extra = '', attrs = '') =>
  `<note${attrs ? ` ${attrs}` : ''}><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration>${extra}</note>`;

function parse(xml: string) {
  const result = parseMusicXml(xml);
  expect(result.tunes).toHaveLength(1);
  const tune = result.tunes[0]!;
  return { tune, voice: tune.voices[0]!, score: tune.voices[0]!.score, result };
}

const notesOf = (elements: readonly AbcScoreElement[]) =>
  elements.filter((e): e is AbcNoteElement => e.type === 'note');
const restsOf = (elements: readonly AbcScoreElement[]) =>
  elements.filter((e): e is AbcRestElement => e.type === 'rest');

/** Four quarter notes C D E F in one 4/4 measure: the plain reference music. */
const PLAIN_NOTES = [60, 62, 64, 65];
const fourNotes = () => note('C', 4, 4) + note('D', 4, 4) + note('E', 4, 4) + note('F', 4, 4);

describe('MuseScore 4 style', () => {
  it('ignores the title block, credits, defaults, encoding, print layout, instruments and visual attributes', () => {
    const head = `
      <work><work-title>Étude</work-title></work>
      <movement-number>1</movement-number>
      <identification>
        <creator type="composer">A. Composer</creator>
        <encoding><software>MuseScore 4.2.1</software><encoding-date>2024-01-01</encoding-date>
          <supports element="accidental" type="yes"/><supports element="beam" type="yes"/></encoding>
      </identification>
      <defaults>
        <scaling><millimeters>7.0</millimeters><tenths>40</tenths></scaling>
        <page-layout><page-height>1683</page-height><page-width>1190</page-width></page-layout>
        <system-layout><system-margins><left-margin>0</left-margin></system-margins></system-layout>
        <appearance><line-width type="stem">0.8333</line-width></appearance>
        <music-font font-family="Leland,Bravura"/><word-font font-family="Edwin" font-size="10"/>
      </defaults>
      <credit page="1"><credit-type>title</credit-type><credit-words default-x="595" font-size="22">Étude</credit-words></credit>
      <credit page="1"><credit-type>composer</credit-type><credit-words>A. Composer</credit-words></credit>`;
    const partList = `<part-list>
      <part-group type="start" number="1"><group-symbol>bracket</group-symbol></part-group>
      <score-part id="P1">
        <part-name>Violin</part-name><part-abbreviation>Vln.</part-abbreviation>
        <score-instrument id="P1-I1"><instrument-name>Violin</instrument-name></score-instrument>
        <score-instrument id="P1-I2"><instrument-name>Violin (pizz.)</instrument-name></score-instrument>
        <midi-device id="P1-I1" port="1"></midi-device>
        <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>41</midi-program><volume>78.7402</volume><pan>0</pan></midi-instrument>
        <midi-instrument id="P1-I2"><midi-channel>2</midi-channel><midi-program>46</midi-program></midi-instrument>
      </score-part>
      <part-group type="stop" number="1"/>
    </part-list>`;
    const inner = `
      <measure number="1" width="300.5">
        <print><system-layout><system-margins><left-margin>50</left-margin><right-margin>0</right-margin></system-margins><top-system-distance>70</top-system-distance></system-layout></print>
        ${ATTR('<clef><sign>G</sign><line>2</line></clef>')}
        <direction placement="above"><direction-type><metronome parentheses="no" default-x="0"><beat-unit>quarter</beat-unit><per-minute>96</per-minute></metronome></direction-type><sound tempo="96"/></direction>
        <note default-x="80"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><stem default-y="-40">up</stem></note>
        <note default-x="120"><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><stem>up</stem></note>
        <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><stem>up</stem></note>
        <note><pitch><step>F</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><stem>up</stem></note>
        <barline location="right"><bar-style>light-heavy</bar-style></barline>
      </measure>`;
    const { tune, voice, score } = parse(doc(inner, head, partList));
    expect(voice.notes).toEqual(PLAIN_NOTES);
    expect(tune.title).toBe('Étude');
    expect(tune.composer).toBe('A. Composer');
    expect(voice.name).toBe('Violin');
    expect(tune.tempo?.bpm).toBe(96);
    expect(score.barCount).toBe(1);
    expect(tune.warnings).toEqual([]);
  });

  it('takes the title and composer from <credit> blocks when there is no <work-title> (Finale, Sibelius)', () => {
    const head = `
      <credit page="1"><credit-type>subtitle</credit-type><credit-words>for violin</credit-words></credit>
      <credit page="1"><credit-type>title</credit-type><credit-words font-size="24">Caprice</credit-words></credit>
      <credit page="1"><credit-type>composer</credit-type><credit-words>N. Paganini</credit-words></credit>`;
    const { tune } = parse(doc(`<measure number="1">${ATTR()}${fourNotes()}</measure>`, head));
    expect(tune.title).toBe('Caprice');
    expect(tune.composer).toBe('N. Paganini');
  });

  it('prefers <work-title> and a creator element to credits', () => {
    const head = `<work><work-title>Real title</work-title></work>
      <identification><creator type="composer">Real Composer</creator></identification>
      <credit><credit-type>title</credit-type><credit-words>Other</credit-words></credit>
      <credit><credit-type>composer</credit-type><credit-words>Other</credit-words></credit>`;
    const { tune } = parse(doc(`<measure number="1">${ATTR()}${fourNotes()}</measure>`, head));
    expect(tune.title).toBe('Real title');
    expect(tune.composer).toBe('Real Composer');
  });

  it('ignores dynamics, wedges, words, pedal, dacapo/segno/coda sounds, offsets and rehearsal marks', () => {
    const directions = `
      <direction placement="below"><direction-type><dynamics><mf/></dynamics></direction-type><sound dynamics="88.89"/></direction>
      <direction placement="below"><direction-type><wedge type="crescendo" number="1"/></direction-type><offset>2</offset></direction>
      <direction><direction-type><words font-style="italic">dolce</words></direction-type></direction>
      <direction><direction-type><rehearsal>A</rehearsal></direction-type></direction>
      <direction><direction-type><segno/></direction-type><sound segno="s1"/></direction>
      <direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction>
      <direction><direction-type><coda/></direction-type><sound coda="c1" tocoda="c2" fine="yes"/></direction>
      <sound forward-repeat="yes"/>`;
    const { voice, tune } = parse(
      doc(`<measure number="1">${ATTR()}${directions}${fourNotes()}</measure>`),
    );
    expect(voice.notes).toEqual(PLAIN_NOTES);
    expect(tune.tempo).toBeUndefined();
    expect(tune.warnings).toEqual([]);
  });

  it('ignores harmony symbols, figured bass, lyrics, articulations, ornaments, fermatas and arpeggio marks', () => {
    const harmony = `<harmony><root><root-step>C</root-step></root><kind text="">major</kind><offset>0</offset></harmony>`;
    const figured = `<figured-bass><figure><figure-number>6</figure-number></figure><duration>4</duration></figured-bass>`;
    const decorated = (step: string, extra: string) =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type>${extra}</note>`;
    const lyric = '<lyric number="1"><syllabic>single</syllabic><text>la</text><extend/></lyric>';
    const inner = `<measure number="1">${ATTR()}${harmony}${figured}
      ${decorated('C', `<notations><articulations><staccato/><accent/></articulations></notations>${lyric}`)}
      ${decorated('D', '<notations><ornaments><trill-mark/><turn/></ornaments></notations>')}
      ${decorated('E', '<notations><fermata type="upright"/></notations>')}
      ${decorated('F', '<notations><arpeggiate direction="up"/><technical><up-bow/><fingering>2</fingering><string>3</string></technical></notations>')}
      </measure>`;
    const { voice, score } = parse(doc(inner));
    expect(voice.notes).toEqual(PLAIN_NOTES);
    expect(voice.fingers).toEqual([undefined, undefined, undefined, 2]);
    expect(score.totalWhole).toBe(1);
  });

  it('keeps a pitched note with print-object="no" (hidden notes still sound)', () => {
    const { voice } = parse(
      doc(
        `<measure number="1">${ATTR()}${note('C', 4, 4)}${note('D', 4, 4, '', 'print-object="no"')}${note('E', 4, 8)}</measure>`,
      ),
    );
    expect(voice.notes).toEqual([60, 62, 64]);
  });
});

describe('Finale / Sibelius / Dorico / Noteflight style', () => {
  it('reads a piano-like part (two staves, clef changes) as its first staff, with the other staff ignored', () => {
    const inner = `
      <measure number="1">
        <attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>
          <staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
        ${note('E', 5, 8, '<voice>1</voice><staff>1</staff>')}${note('G', 5, 8, '<voice>1</voice><staff>1</staff>')}
        <backup><duration>16</duration></backup>
        ${note('C', 3, 16, '<voice>5</voice><staff>2</staff>')}
      </measure>
      <measure number="2">
        <attributes><clef number="2"><sign>G</sign><line>2</line></clef></attributes>
        ${note('A', 5, 16, '<voice>1</voice><staff>1</staff>')}
        <backup><duration>16</duration></backup>
        ${note('E', 4, 8, '<voice>5</voice><staff>2</staff>')}${note('F', 4, 8, '<voice>5</voice><staff>2</staff>')}
      </measure>`;
    const { voice, score, tune } = parse(doc(inner));
    expect(voice.notes).toEqual([76, 79, 81]);
    expect(score.barStartsWhole).toEqual([0, 1]);
    expect(score.totalWhole).toBe(2);
    expect(tune.warnings.join(' ')).toMatch(/more than one staff or voice/);
  });

  it('reads Dorico-style time signatures (single-number, dotted-note) and huge divisions', () => {
    const inner = `<measure number="1">
      <attributes><divisions>768</divisions><key><fifths>0</fifths></key><time symbol="single-number"><beats>3</beats><beat-type>4</beat-type></time></attributes>
      ${note('C', 4, 768)}${note('D', 4, 768)}${note('E', 4, 768)}</measure>
      <measure number="2"><attributes><time symbol="dotted-note"><beats>6</beats><beat-type>8</beat-type></time></attributes>
      ${note('F', 4, 384)}${note('G', 4, 384)}${note('A', 4, 384)}${note('B', 4, 384)}${note('C', 5, 384)}${note('D', 5, 384)}</measure>`;
    const { tune, score, voice } = parse(doc(inner));
    expect(tune.meter).toMatchObject({ numerator: 3, denominator: 4, symbol: undefined });
    const meters = score.elements.filter((e) => e.type === 'meter');
    expect(meters.map((m) => [m.at, m.meter.display])).toEqual([
      [0, '3/4'],
      [0.75, '6/8'],
    ]);
    expect(voice.notes).toEqual([60, 62, 64, 65, 67, 69, 71, 72, 74]);
    expect(notesOf(score.elements)[3]!.duration).toBe(0.125);
    expect(score.barStartsWhole).toEqual([0, 0.75]);
  });

  it('accepts decimal <divisions> and <duration> values', () => {
    const { score } = parse(
      doc(
        `<measure number="1"><attributes><divisions>2.0</divisions></attributes>${note('C', 4, 2)}${note('D', 4, 2.0)}${note('E', 4, 4.0)}</measure>`,
      ),
    );
    expect(notesOf(score.elements).map((n) => n.duration)).toEqual([0.25, 0.25, 0.5]);
  });

  it('ignores <cancel> in a key, and reads a key-step / key-accidental signature (Dorico, Sibelius)', () => {
    const cancelled = parse(
      doc(
        `<measure number="1"><attributes><divisions>4</divisions><key><cancel>-2</cancel><fifths>1</fifths><mode>major</mode></key></attributes>${note('F', 4, 16)}</measure>`,
      ),
    );
    expect(cancelled.score.elements[0]).toMatchObject({ fifths: 1, offsets: { F: 1 } });
    expect(cancelled.tune.key).toBe('G');

    const custom = parse(
      doc(
        `<measure number="1"><attributes><divisions>4</divisions><key><key-step>B</key-step><key-alter>-1</key-alter><key-accidental>flat</key-accidental><key-step>E</key-step><key-alter>-1</key-alter><key-accidental>flat</key-accidental><key-step>F</key-step><key-alter>1</key-alter><key-accidental>sharp</key-accidental></key></attributes>${note('B', 4, 4)}${note('E', 5, 4)}${note('F', 5, 8)}</measure>`,
      ),
    );
    expect(custom.score.elements[0]).toMatchObject({
      fifths: undefined,
      offsets: { B: -1, E: -1, F: 1 },
    });
    // Notes are pitched as written; the signature only decides how the score draws them.
    expect(custom.voice.notes).toEqual([71, 76, 77]);
  });

  it('survives odd measure numbers ("X1", "0", "", text) and implicit measures anywhere', () => {
    const inner = ['0', 'X1', 'S2', '', '12a', '5']
      .map(
        (number, i) =>
          `<measure number="${number}"${i === 0 || i === 4 ? ' implicit="yes"' : ''} non-controlling="no">${i === 0 ? ATTR() : ''}${i === 0 || i === 4 ? note('C', 4, 8) : fourNotes()}</measure>`,
      )
      .join('');
    const { score, voice } = parse(doc(inner));
    // pickup (half), 3 full bars, a short implicit bar in the middle of the piece, one full bar.
    expect(voice.notes).toHaveLength(1 + 3 * 4 + 1 + 4);
    expect(score.barCount).toBe(6);
    expect(score.pickupWhole).toBe(0.5);
    expect(score.barStartsWhole).toEqual([0, 0.5, 1.5, 2.5, 3.5, 4]);
  });

  it('reads <tie> without <tied> and <tied> without <tie> as ties, and merges across a bar', () => {
    const onlyTie = parse(
      doc(
        `<measure number="1">${ATTR()}${note('C', 4, 8)}${note('G', 4, 4)}${note('A', 4, 4, '<tie type="start"/>')}</measure>
         <measure number="2">${note('A', 4, 8, '<tie type="stop"/>')}${note('B', 4, 8)}</measure>`,
      ),
    );
    expect(onlyTie.voice.notes).toEqual([60, 67, 69, 71]);
    expect(notesOf(onlyTie.score.elements)[2]).toMatchObject({ start: 0.75, duration: 0.75 });

    const onlyTied = parse(
      doc(
        `<measure number="1">${ATTR()}${note('C', 4, 8)}${note('G', 4, 4)}${note('A', 4, 4, '<notations><tied type="start"/></notations>')}</measure>
         <measure number="2">${note('A', 4, 8, '<notations><tied type="stop"/></notations>')}${note('B', 4, 8)}</measure>`,
      ),
    );
    expect(onlyTied.voice.notes).toEqual([60, 67, 69, 71]);
    expect(notesOf(onlyTied.score.elements)[2]).toMatchObject({ start: 0.75, duration: 0.75 });
  });

  it('skips grace notes that carry <duration>0</duration> (or none), with their <chord/> partners', () => {
    const grace = (step: string, extra = '') =>
      `<note><grace slash="yes"/>${extra}<pitch><step>${step}</step><octave>5</octave></pitch><duration>0</duration><voice>1</voice><type>16th</type></note>`;
    const { voice, score, tune } = parse(
      doc(
        `<measure number="1">${ATTR()}${grace('D')}${grace('F', '<chord/>')}${note('C', 5, 8)}${grace('B')}${note('A', 4, 8)}</measure>`,
      ),
    );
    expect(voice.notes).toEqual([72, 69]);
    expect(notesOf(score.elements).map((n) => n.start)).toEqual([0, 0.5]);
    expect(tune.warnings.join(' ')).toMatch(/3 grace notes skipped/);
  });

  it('reads a tuplet marked bracket="no" with show-number, and <normal-type> as written by Finale', () => {
    const t = (step: string, mark = '') =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes><normal-type>eighth</normal-type></time-modification>${mark ? `<notations>${mark}</notations>` : ''}</note>`;
    const { score } = parse(
      doc(
        `<measure number="1"><attributes><divisions>6</divisions></attributes>
        ${t('C', '<tuplet type="start" bracket="no" show-number="actual"><tuplet-actual><tuplet-number>3</tuplet-number></tuplet-actual></tuplet>')}${t('D')}${t('E', '<tuplet type="stop"/>')}
        ${note('F', 4, 18)}</measure>`,
      ),
    );
    const notes = notesOf(score.elements);
    expect(
      notes
        .slice(0, 3)
        .map((n) => n.tuplet && [n.tuplet.actual, n.tuplet.normal, n.tuplet.size, n.tuplet.index]),
    ).toEqual([
      [3, 2, 3, 0],
      [3, 2, 3, 1],
      [3, 2, 3, 2],
    ]);
    expect(notes[0]!.notated).toBe(0.125);
    expect(notes[0]!.duration).toBeCloseTo(1 / 12, 12);
    expect(notes[3]!.start).toBeCloseTo(0.25, 12);
  });

  it('reads multi-measure rests (a <measure-style> and a run of whole-measure rests)', () => {
    const rest = `<note><rest measure="yes"/><duration>16</duration></note>`;
    const { score, voice } = parse(
      doc(
        `<measure number="1">${ATTR('<measure-style><multiple-rest>3</multiple-rest></measure-style>')}${rest}</measure>
         <measure number="2">${rest}</measure><measure number="3">${rest}</measure>
         <measure number="4">${note('G', 4, 16)}</measure>`,
      ),
    );
    expect(voice.notes).toEqual([67]);
    expect(restsOf(score.elements).map((r) => [r.start, r.duration])).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(notesOf(score.elements)[0]!.start).toBe(3);
  });

  it('survives a measure with a <print> page break, <bookmark>, <link> and <grouping> children', () => {
    const { voice } = parse(
      doc(
        `<measure number="1">${ATTR()}<print new-page="yes" page-number="2"/><bookmark id="b1"/><link xlink:href="x" xmlns:xlink="http://www.w3.org/1999/xlink"/><grouping type="start" number="1"/>${fourNotes()}</measure>`,
      ),
    );
    expect(voice.notes).toEqual(PLAIN_NOTES);
  });

  it('reads Noteflight-style output: no <voice>, no <type>, rests with <display-step>, and attributes on every measure', () => {
    const rest = `<note><rest><display-step>B</display-step><display-octave>4</display-octave></rest><duration>4</duration></note>`;
    const inner = [0, 1]
      .map(
        (m) =>
          `<measure number="${m + 1}">${ATTR()}${note('C', 4, 4)}${rest}${note('E', 4, 8)}</measure>`,
      )
      .join('');
    const { score, voice } = parse(doc(inner));
    expect(voice.notes).toEqual([60, 64, 60, 64]);
    expect(restsOf(score.elements).map((r) => r.start)).toEqual([0.25, 1.25]);
    expect(score.elements.filter((e) => e.type === 'key')).toHaveLength(1);
    expect(score.elements.filter((e) => e.type === 'meter')).toHaveLength(1);
  });

  it('survives a score with Windows line endings, tabs and a leading blank line', () => {
    const xml = doc(`<measure number="1">${ATTR()}${fourNotes()}</measure>`)
      .replace(/\n/g, '\r\n')
      .replace(/ {2}/g, '\t');
    expect(parse(`\r\n\r\n${xml}`).voice.notes).toEqual(PLAIN_NOTES);
  });
});

describe('real-world files are practicable end to end', () => {
  it('a Sibelius-like violin part with pickup, repeats, slurs and a tempo builds a practice sequence', () => {
    const slur = (type: string) =>
      `<notations><slur type="${type}" number="1" placement="above"/></notations>`;
    const inner = `
      <measure number="0" implicit="yes" width="120">${ATTR('', 2)}
        <direction placement="above"><direction-type><words>Allegretto</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>108</per-minute></metronome></direction-type><sound tempo="108"/></direction>
        ${note('A', 4, 4)}</measure>
      <measure number="1">
        <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>
        ${note('D', 5, 8, slur('start'))}${note('E', 5, 4)}${note('F', 5, 4, slur('stop')).replace('<pitch><step>F</step>', '<pitch><step>F</step><alter>1</alter>')}</measure>
      <measure number="2">${note('E', 5, 8)}${note('D', 5, 8)}
        <barline location="right"><bar-style>light-heavy</bar-style><ending number="1, 2" type="stop"/><repeat direction="backward"/></barline></measure>`;
    const { tune, voice } = parse(doc(inner, '<work><work-title>Piece</work-title></work>'));
    expect(tune.key).toBe('D');
    expect(tune.tempo).toEqual({ beatLengthWhole: 0.25, bpm: 108, text: 'Allegretto' });
    expect(voice.spellings.map(formatSpelling)).toEqual(['A4', 'D5', 'E5', 'F#5', 'E5', 'D5']);
    const built = buildAbcPracticeSequence(tune);
    expect(built.status).toBe('ok');
    if (built.status === 'ok') {
      expect(built.piece.pickupWhole).toBe(0.25);
      expect(built.piece.barCount).toBe(3);
    }
  });
});

describe('a file with an element missing or empty never causes an internal failure', () => {
  const minuet = readFileSync(
    fileURLToPath(new URL('./test-fixtures/hand-written-minuet.musicxml', import.meta.url)),
    'utf8',
  );
  const tags = [...new Set([...minuet.matchAll(/<([a-z][a-z0-9-]*)[ />]/g)].map((m) => m[1]!))];
  const INTERNAL_FAILURE = 'This MusicXML file could not be read.';

  it('has a rich enough fixture to mutate', () => {
    expect(tags.length).toBeGreaterThan(30);
  });

  it.each(tags)('with every <%s> element removed', (tag) => {
    const removed = minuet
      .replace(new RegExp(`<${tag}(\\s[^>]*)?/>`, 'g'), '')
      .replace(new RegExp(`<${tag}(\\s[^>]*)?>[\\s\\S]*?</${tag}>`, 'g'), '');
    const result = parseMusicXml(removed);
    expect(result.warnings).not.toContain(INTERNAL_FAILURE);
    for (const tune of result.tunes) expect(tune.warnings).not.toContain(INTERNAL_FAILURE);
  });

  it.each(tags)('with every <%s> element emptied or filled with nonsense', (tag) => {
    for (const filler of ['', 'x', '-1', '99999999999', '1e400']) {
      const changed = minuet.replace(
        new RegExp(`(<${tag}(?:\\s[^>]*)?>)([^<]*)(</${tag}>)`, 'g'),
        `$1${filler}$3`,
      );
      const result = parseMusicXml(changed);
      expect(result.warnings).not.toContain(INTERNAL_FAILURE);
      for (const tune of result.tunes) expect(tune.warnings).not.toContain(INTERNAL_FAILURE);
    }
  });
});
