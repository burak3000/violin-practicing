/**
 * Display-only dropout hold for the *raw* per-hop `FingerTunerReading`.
 *
 * The practice screens' "Hearing B4 (+8c from target)" line is built from the
 * raw reading of each hop. A real bowed string drops out of the detector for a
 * hop or two now and then (bow change, a weak hop between two good ones), and
 * with no hold the line flashes "No signal" between two readings of the same
 * note -- the flicker the Finger Tuner already avoids via
 * `TunerDisplaySmoother`'s `dropoutHoldMs`.
 *
 * This holds only what is *shown*: scoring consumes the separate, unmodified
 * `PitchReading`, so a dropout still breaks a dwell exactly as before. A
 * dropout longer than `holdMs` passes through unchanged.
 */

import type { FingerTunerReading } from './finger-tuner.js';

/** Same default as the Finger Tuner display's dropout hold. */
export const DEFAULT_READING_DROPOUT_HOLD_MS = 200;

export class ReadingDropoutHold {
  private readonly holdMs: number;
  private lastReading: FingerTunerReading | undefined;
  private lastReadingTimestampMs: number | undefined;

  constructor(holdMs: number = DEFAULT_READING_DROPOUT_HOLD_MS) {
    this.holdMs = holdMs;
  }

  reset(): void {
    this.lastReading = undefined;
    this.lastReadingTimestampMs = undefined;
  }

  /** Returns what to *display* for this hop (never use the result for scoring). */
  update(raw: FingerTunerReading, timestampMs: number): FingerTunerReading {
    if (raw.status === 'reading') {
      this.lastReading = raw;
      this.lastReadingTimestampMs = timestampMs;
      return raw;
    }
    if (
      this.lastReading !== undefined &&
      this.lastReadingTimestampMs !== undefined &&
      timestampMs >= this.lastReadingTimestampMs &&
      timestampMs - this.lastReadingTimestampMs <= this.holdMs
    ) {
      return this.lastReading;
    }
    this.lastReading = undefined;
    this.lastReadingTimestampMs = undefined;
    return raw;
  }
}
