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

## Position practice (`positions/`)

The 1st, 2nd and 3rd position exercises from `../abc-music/positions/`, with finger numbers. A MusicXML file holds one piece
and an ABC file may hold many, so **each tune of the ABC file is its own MusicXML file**: `positions/<ABC file name>/NN-<title>.musicxml`,
NN being the tune's place in the ABC file. Import them one at a time (the "Tune N of M" bar of a multi-tune ABC file does not exist
for MusicXML). See `../abc-music/positions/README.md` for what each exercise is for and how to practice it. The 4th and 5th position
files, the shifts, the slides and the D jump are not converted yet.

| File                                                                                        | Exercise                                                   | Same music as                                          |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| `positions/p1-first-position/01-finger-blocks-on-every-string-g-major.musicxml`             | P1-01 Finger blocks on every string - G major              | tune 1 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/02-finger-blocks-on-every-string-d-major.musicxml`             | P1-02 Finger blocks on every string - D major              | tune 2 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/03-finger-blocks-on-every-string-c-major.musicxml`             | P1-03 Finger blocks on every string - C major              | tune 3 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/04-low-and-high-fingers-in-three-speeds-a-string.musicxml`     | P1-04 Low and high fingers in three speeds - A string      | tune 4 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/05-anchored-fingers-and-skips-a-string-g-major.musicxml`       | P1-05 Anchored fingers and skips - A string, G major       | tune 5 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/06-octave-and-unison-checks.musicxml`                          | P1-06 Octave and unison checks                             | tune 6 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/07-g-major-scale-4th-fingers-instead-of-open-strings.musicxml` | P1-07 G major scale, 4th fingers instead of open strings   | tune 7 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/08-ode-to-joy-in-1st-position.musicxml`                        | P1-08 Ode to Joy in 1st position                           | tune 8 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p1-first-position/09-finger-drops-neighbouring-pairs-a-string-g-major.musicxml`  | P1-09 Finger drops, neighbouring pairs - A string, G major | tune 9 of `abc-music/positions/p1-first-position.abc`  |
| `positions/p2-second-position/01-finger-blocks-d-major-g-d-a-strings.musicxml`              | P2-01 Finger blocks - D major, G D A strings               | tune 1 of `abc-music/positions/p2-second-position.abc` |
| `positions/p2-second-position/02-finger-blocks-g-major-g-d-e-strings.musicxml`              | P2-02 Finger blocks - G major, G D E strings               | tune 2 of `abc-music/positions/p2-second-position.abc` |
| `positions/p2-second-position/03-d-major-scale-in-2nd-position-g-d-a-strings.musicxml`      | P2-03 D major scale in 2nd position - G D A strings        | tune 3 of `abc-music/positions/p2-second-position.abc` |
| `positions/p2-second-position/04-anchored-fingers-and-skips-a-string-d-major.musicxml`      | P2-04 Anchored fingers and skips - A string, D major       | tune 4 of `abc-music/positions/p2-second-position.abc` |
| `positions/p2-second-position/05-ode-to-joy-in-2nd-position.musicxml`                       | P2-05 Ode to Joy in 2nd position                           | tune 5 of `abc-music/positions/p2-second-position.abc` |
| `positions/p2-second-position/06-finger-drops-neighbouring-pairs-a-string-d-major.musicxml` | P2-06 Finger drops, neighbouring pairs - A string, D major | tune 6 of `abc-music/positions/p2-second-position.abc` |
| `positions/p3-third-position/01-finger-blocks-on-every-string-c-major.musicxml`             | P3-01 Finger blocks on every string - C major              | tune 1 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/02-finger-blocks-g-major-d-a-e-strings.musicxml`               | P3-02 Finger blocks - G major, D A E strings               | tune 2 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/03-c-major-scale-in-3rd-position-all-four-strings.musicxml`    | P3-03 C major scale in 3rd position - all four strings     | tune 3 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/04-g-major-one-octave-in-3rd-position-d-a-strings.musicxml`    | P3-04 G major one octave in 3rd position - D A strings     | tune 4 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/05-d-major-one-octave-in-3rd-position-a-e-strings.musicxml`    | P3-05 D major one octave in 3rd position - A E strings     | tune 5 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/06-landmark-checks-in-3rd-position.musicxml`                   | P3-06 Landmark checks in 3rd position                      | tune 6 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/07-anchored-fingers-and-skips-a-string-g-major.musicxml`       | P3-07 Anchored fingers and skips - A string, G major       | tune 7 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/08-ode-to-joy-in-3rd-position.musicxml`                        | P3-08 Ode to Joy in 3rd position                           | tune 8 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/09-twinkle-twinkle-in-3rd-position.musicxml`                   | P3-09 Twinkle Twinkle in 3rd position                      | tune 9 of `abc-music/positions/p3-third-position.abc`  |
| `positions/p3-third-position/10-finger-drops-neighbouring-pairs-a-string-g-major.musicxml`  | P3-10 Finger drops, neighbouring pairs - A string, G major | tune 10 of `abc-music/positions/p3-third-position.abc` |

## How they were made

They are **generated, not typed or exported**: `packages/core/scripts/musicxml-fixtures.mjs examples` (and `... positions` for `positions/`) reads the
matching ABC file with the app's ABC parser and writes it as MusicXML (notes, spellings, finger numbers, rhythm, bars,
repeats, ties, slurs, tuplets, key, meter, tempo). Before a file is written, the script reads the MusicXML back with the
app's MusicXML parser and compares it with the ABC parse, and refuses to write it if anything differs. The `.mxl` is the
same XML in a ZIP archive laid out like the ones MuseScore writes (a `META-INF/container.xml` naming the score).
`packages/core/src/musicxml/musicxml-examples.test.ts` repeats the comparison on every file in this folder and checks that
each one can be practiced and drawn.

To regenerate: `node packages/core/scripts/musicxml-fixtures.mjs examples` and `... positions` (from the repository root or from `packages/core`).

## What they are not

**None of these files was exported by a real notation editor** (MuseScore, Finale, Sibelius, Dorico, Noteflight). They
follow the MusicXML 4.0 format as this repository's writer produces it, so they prove the import path works but not that
every editor's quirks are handled. If you have a real export, try it.
