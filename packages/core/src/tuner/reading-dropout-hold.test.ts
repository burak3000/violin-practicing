import { describe, expect, it } from 'vitest';
import { analyzeTunerReading } from './finger-tuner.js';
import { ReadingDropoutHold } from './reading-dropout-hold.js';

const reading = analyzeTunerReading({ voiced: true, frequencyHz: 440, confidence: 1 });
const none = analyzeTunerReading({ voiced: false, frequencyHz: 0, confidence: 0 });

describe('ReadingDropoutHold', () => {
  it('passes real readings through unchanged', () => {
    const hold = new ReadingDropoutHold(200);
    expect(hold.update(reading, 0)).toBe(reading);
  });

  it('keeps showing the last reading through a short dropout', () => {
    const hold = new ReadingDropoutHold(200);
    hold.update(reading, 1000);
    expect(hold.update(none, 1012)).toBe(reading);
    expect(hold.update(none, 1200)).toBe(reading);
  });

  it('lets a longer dropout through, and does not resurrect the note afterwards', () => {
    const hold = new ReadingDropoutHold(200);
    hold.update(reading, 1000);
    expect(hold.update(none, 1201)).toBe(none);
    expect(hold.update(none, 1210)).toBe(none);
  });

  it('measures the hold from the last real reading, not the last dropout', () => {
    const hold = new ReadingDropoutHold(200);
    hold.update(reading, 1000);
    hold.update(none, 1100);
    expect(hold.update(none, 1250)).toBe(none);
  });

  it('shows nothing held before any reading and after reset()', () => {
    const hold = new ReadingDropoutHold(200);
    expect(hold.update(none, 0)).toBe(none);
    hold.update(reading, 10);
    hold.reset();
    expect(hold.update(none, 20)).toBe(none);
  });

  it('ignores a clock that went backwards', () => {
    const hold = new ReadingDropoutHold(200);
    hold.update(reading, 1000);
    expect(hold.update(none, 500)).toBe(none);
  });
});
