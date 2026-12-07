import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { timeStretch } from './dsp.ts';

function sine(n: number, freq = 440, rate = 24000): Int16Array {
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(12000 * Math.sin((2 * Math.PI * freq * i) / rate));
  return out;
}

describe('timeStretch', () => {
  it('copies when the target length equals the input', () => {
    const input = sine(480);
    const out = timeStretch(input, 24000, 480);
    assert.deepEqual([...out], [...input]);
  });

  it('always returns exactly the target number of samples', () => {
    assert.equal(timeStretch(sine(552), 24000, 480).length, 480); // compress (speed up)
    assert.equal(timeStretch(sine(400), 24000, 480).length, 480); // stretch
  });

  it('returns silence of the target length for empty input', () => {
    const out = timeStretch(new Int16Array(0), 24000, 480);
    assert.equal(out.length, 480);
    assert.ok(out.every((s) => s === 0));
  });

  it('compressing a tone preserves energy (not silence, bounded amplitude)', () => {
    const out = timeStretch(sine(1150), 24000, 1000);
    assert.equal(out.length, 1000);
    const peak = out.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    assert.ok(peak > 4000, 'should carry real signal');
    assert.ok(peak <= 32767);
  });
});
