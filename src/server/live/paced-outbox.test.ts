/** SILENCE-GENTLE: audio held back is sent at the pace it was spoken: nothing dropped, nothing out of order. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PacedOutbox } from './paced-outbox.ts';

const piece = (n: number): Buffer => Buffer.from([n]);

describe('SILENCE-GENTLE paced outbox', () => {
  it('sends what waited at real time, then catches up at 1.25 times, in order', () => {
    const box = new PacedOutbox();
    const sent: { n: number; at: number }[] = [];
    let n = 0;
    for (; n < 100; n++) box.push(piece(n), 20); // 2 s kept
    box.pace(0);
    let emptyAt = 0;
    for (let now = 20; emptyAt === 0; now += 20) {
      box.push(piece(n++), 20); // somebody goes on speaking
      for (const { buf } of box.due(now)) sent.push({ n: buf[0] ?? -1, at: now });
      if (box.empty) emptyAt = now;
    }
    assert.deepEqual(sent.map((s) => s.n), Array.from({ length: n }, (_, i) => i % 256));
    const during = (from: number, to: number): number => sent.filter((s) => s.at > from && s.at <= to).length * 20;
    assert.equal(during(0, 1000), 1000, 'one second of audio in one second');
    assert.equal(during(0, 2000), 2000, 'the 2 s kept take 2 s');
    assert.equal(during(2000, 6000), 5000, '5 s of audio in 4 s');
    assert.equal(emptyAt, 10_000, '2 s behind are made up in 8 s');
  });

  it('sends no more than the time that passed, however unevenly it is asked', () => {
    const box = new PacedOutbox();
    for (let i = 0; i < 10; i++) box.push(piece(i), 100);
    box.pace(5000);
    assert.equal(box.due(5000).length, 0);
    assert.equal(box.due(5099).length, 0);
    assert.equal(box.due(5350).length, 3);
    assert.equal(box.due(5400).length, 1);
    assert.equal(box.queuedMs, 600);
  });
});
