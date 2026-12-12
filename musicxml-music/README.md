# MusicXML examples

Ready-to-import MusicXML files for the **ABC Notation** tab (the tab imports ABC, MusicXML and
compressed MusicXML). Each one has the same music as an ABC file in `../abc-music/`.

| File                               | What it is                                                                                                                                  | Same music as                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `g-major-scale-2-octaves.musicxml` | G major scale, two octaves up and down, first position, finger numbers                                                                      | `abc-music/scales/g-major-scale-2-octaves.abc` |
| `01_g-major-arpeggio.musicxml`     | G major arpeggio, two octaves, 3/4, finger numbers                                                                                          | `abc-music/arpeggios/01_g-major-arpeggio.abc`  |
| `frere-jacques.musicxml`           | Frere Jacques (traditional French round, public domain), 4/4, eighth-note pairs                                                             | `abc-music/frere-jacques.abc`                  |
| `little-waltz.musicxml`            | A short self-made waltz in G, 3/4: a one-beat pickup, a repeated section, a tie over a bar line, a slur, a triplet, finger numbers, a tempo | `abc-music/little-waltz.abc`                   |
| `little-waltz.mxl`                 | The same waltz as a **compressed** MusicXML file (a ZIP with `META-INF/container.xml`), to try the `.mxl` path                              | `abc-music/little-waltz.abc`                   |

Everything here is public domain or written for this repository.

## How they were made

They are **generated, not typed or exported**: `packages/core/scripts/musicxml-fixtures.mjs examples` reads the
matching ABC file with the app's ABC parser and writes it as MusicXML (notes, spellings, finger numbers, rhythm, bars,
repeats, ties, slurs, tuplets, key, meter, tempo). Before a file is written, the script reads the MusicXML back with the
app's MusicXML parser and compares it with the ABC parse, and refuses to write it if anything differs. The `.mxl` is the
same XML in a ZIP archive laid out like the ones MuseScore writes (a `META-INF/container.xml` naming the score).
`packages/core/src/musicxml/musicxml-examples.test.ts` repeats the comparison on every file in this folder and checks that
each one can be practiced and drawn.

To regenerate: `node packages/core/scripts/musicxml-fixtures.mjs examples` (from the repository root or from `packages/core`).

## What they are not

**None of these files was exported by a real notation editor** (MuseScore, Finale, Sibelius, Dorico, Noteflight). They
follow the MusicXML 4.0 format as this repository's writer produces it, so they prove the import path works but not that
every editor's quirks are handled. If you have a real export, try it.
