import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PacingController, AudioPacer, type PacingEvent } from './pacing.ts';

describe('PacingController', () => {
  it('stays at 1× below the fast threshold', () => {
    const c = new PacingController();
    c.enqueue(3000);
    assert.equal(c.speed, 1);
  });

  it('speeds up past the fast threshold and resumes 1× once caught up', () => {
    const events: PacingEvent[] = [];
    const c = new PacingController({}, (e) => events.push(e));
    c.enqueue(5000);
    assert.equal(c.speed, 1.15);
    assert.ok(events.some((e) => e.type === 'speed' && e.speed === 1.15));
    // Drain below the resume threshold.
    for (let i = 0; i < 300; i++) c.consume(20);
    assert.equal(c.speed, 1);
  });

  it('jumps to the live edge past the jump threshold, dropping the excess', () => {
    const events: PacingEvent[] = [];
    const c = new PacingController({}, (e) => events.push(e));
    c.enqueue(13000);
    const jump = events.find((e) => e.type === 'jump');
    assert.ok(jump);
    assert.equal(jump.backlogMs, 1500); // live-edge tail
    assert.equal(Math.round(jump.droppedMs), 11500);
    assert.equal(Math.round(c.backlogMs), 1500);
  });

  it('consumes more input than output while speeding up, and never goes negative', () => {
    const c = new PacingController();
    c.enqueue(5000);
    const r = c.consume(100);
    assert.ok(r.consumeMs > 100); // 1.15×
    c.enqueue(0);
    // Drain everything; backlog bottoms out at 0 with silence filling the rest.
    for (let i = 0; i < 1000; i++) c.consume(100);
    assert.equal(c.backlogMs, 0);
    const tail = c.consume(100);
    assert.equal(tail.consumeMs, 0);
    assert.equal(tail.silenceMs, 100);
  });
});

describe('AudioPacer', () => {
  it('tracks backlog in ms and emits frames of the right size', () => {
    const pacer = new AudioPacer({ sampleRate: 24000 });
    pacer.push(new Int16Array(24000)); // 1000 ms
    assert.equal(Math.round(pacer.backlogMs), 1000);
    const frame = pacer.pull(20); // 20 ms @ 24k = 480 samples
    assert.equal(frame.length, 480);
    assert.ok(pacer.backlogMs < 1000);
  });

  it('returns silence of the right size when the queue is empty', () => {
    const pacer = new AudioPacer({ sampleRate: 24000 });
    const frame = pacer.pull(20);
    assert.equal(frame.length, 480);
    assert.ok(frame.every((s) => s === 0));
  });
});

describe('AudioPacer jump to live', () => {
  // A ramp: sample i holds i % 30000, so what plays next tells where in the queue we are.
  const ramp = (n: number, from: number): Int16Array => Int16Array.from({ length: n }, (_, i) => (from + i) % 30000 + 1);

  it('on the team\'s request drops the old queue, so the next frame is from the live edge', () => {
    const pacer = new AudioPacer({ sampleRate: 1000 });
    pacer.push(ramp(8000, 0)); // 8 s queued, under the automatic jump
    const dropped = pacer.jumpToLive();
    assert.equal(Math.round(dropped), 6500);
    assert.equal(Math.round(pacer.backlogMs), 1500);
    const frame = pacer.pull(20);
    assert.equal(frame[0], 6501); // the start of the kept 1.5 s tail, not the start of the queue
  });

  it('does nothing when already at the live edge', () => {
    const pacer = new AudioPacer({ sampleRate: 1000 });
    pacer.push(ramp(1000, 0));
    assert.equal(pacer.jumpToLive(), 0);
    assert.equal(pacer.pull(20)[0], 1);
  });

  it('the automatic jump also really drops the buffered audio', () => {
    const pacer = new AudioPacer({ sampleRate: 1000 });
    pacer.push(ramp(13000, 0));
    assert.equal(Math.round(pacer.backlogMs), 1500);
    assert.equal(pacer.pull(20)[0], 11501);
  });
});
