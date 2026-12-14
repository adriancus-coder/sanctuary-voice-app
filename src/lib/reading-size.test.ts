import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READING_SIZES_REM, READING_STEP_MIN, READING_STEP_MAX, clampReadingStep, readingSizeRem, readingHyphenates } from './reading-size.ts';

test('there are at least five steps, each larger than the one before', () => {
  assert.ok(READING_SIZES_REM.length >= 5);
  assert.equal(READING_STEP_MAX - READING_STEP_MIN + 1, READING_SIZES_REM.length);
  for (let i = 1; i < READING_SIZES_REM.length; i += 1) {
    const before = READING_SIZES_REM[i - 1] ?? 0;
    const size = READING_SIZES_REM[i] ?? 0;
    // A step the eye notices, but not a jump.
    assert.ok(size / before >= 1.08 && size / before <= 1.2, `step ${String(i)}`);
  }
});

test('the default is clearly larger than the 1.35rem the text had before', () => {
  assert.ok(readingSizeRem(0) >= 1.35 * 1.15);
  assert.ok(READING_STEP_MIN < 0 && READING_STEP_MAX > 0);
});

test('the largest step leaves about fifteen letters on a 320 px line', () => {
  const line = 320 - 2 * 16;
  const letter = readingSizeRem(READING_STEP_MAX) * 16 * 0.5;
  assert.ok(line / letter >= 14);
});

test('a step outside the range, or not a number, is brought back', () => {
  assert.equal(clampReadingStep(99), READING_STEP_MAX);
  assert.equal(clampReadingStep(-99), READING_STEP_MIN);
  assert.equal(clampReadingStep(1.4), 1);
  assert.equal(clampReadingStep(Number.NaN), 0);
  assert.equal(clampReadingStep('3'), 0);
  assert.equal(clampReadingStep(undefined), 0);
  assert.equal(readingSizeRem(99), readingSizeRem(READING_STEP_MAX));
});

test('words are hyphenated more readily only at the large steps', () => {
  assert.equal(readingHyphenates(READING_STEP_MIN), false);
  assert.equal(readingHyphenates(0), false);
  assert.equal(readingHyphenates(READING_STEP_MAX), true);
});
