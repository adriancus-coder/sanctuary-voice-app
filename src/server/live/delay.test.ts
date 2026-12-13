import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DelayTracker, toDelivery, planDelayFix } from './delay.ts';

describe('toDelivery', () => {
  it('adds the trip and the phone buffer', () => {
    assert.deepEqual(toDelivery({ transitMs: 120.4, bufferMs: 180.2 }, 5), { transitMs: 120, bufferMs: 180, totalMs: 300, atMs: 5 });
  });
  it('works without a buffer figure', () => {
    assert.deepEqual(toDelivery({ transitMs: 90, bufferMs: null }, 5), { transitMs: 90, bufferMs: null, totalMs: 90, atMs: 5 });
  });
  it('rejects a report from a phone whose clock is not aligned', () => {
    assert.equal(toDelivery({ transitMs: -4000, bufferMs: 100 }, 5), null);
    assert.equal(toDelivery({ transitMs: 9_000_000, bufferMs: 100 }, 5), null);
    assert.equal(toDelivery({ transitMs: Number.NaN, bufferMs: 100 }, 5), null);
  });
  it('clamps a slightly negative trip to zero (clock jitter)', () => {
    assert.equal(toDelivery({ transitMs: -12, bufferMs: null }, 5)?.transitMs, 0);
  });
});

describe('DelayTracker', () => {
  it('keeps one sample per time bucket and summarises', () => {
    const t = new DelayTracker({ bucketMs: 10_000 });
    t.record('ch', 'A1B2', { atMs: 1000, translationMs: 2000, deliveryMs: 300 });
    t.record('ch', 'A1B2', { atMs: 4000, translationMs: 2100, deliveryMs: 500 }); // same bucket → replaces
    t.record('ch', 'A1B2', { atMs: 12_000, translationMs: null, deliveryMs: 100 });
    assert.equal(t.series('ch', 'A1B2').length, 2);
    assert.deepEqual(t.summary('ch', 'A1B2'), { samples: 2, avgDeliveryMs: 300, maxDeliveryMs: 500 });
  });

  it('caps the series and clears per church', () => {
    const t = new DelayTracker({ bucketMs: 1, maxSamples: 3 });
    for (let i = 0; i < 10; i++) t.record('ch', 'X', { atMs: i, translationMs: 0, deliveryMs: i });
    assert.deepEqual(
      t.series('ch', 'X').map((s) => s.deliveryMs),
      [7, 8, 9],
    );
    t.record('other', 'X', { atMs: 1, translationMs: 0, deliveryMs: 1 });
    t.clear('ch');
    assert.equal(t.series('ch', 'X').length, 0);
    assert.equal(t.series('other', 'X').length, 1);
    assert.equal(t.summary('ch', 'X'), null);
  });
});

describe('planDelayFix', () => {
  it('jumps to live when audio is queued', () => {
    assert.deepEqual(planDelayFix({ queuedMs: 6000, engineMs: 3000, deliveryMs: 800, hasDevice: true }), ['jump']);
  });
  it('restarts the engine when it has become slow', () => {
    assert.deepEqual(planDelayFix({ queuedMs: 200, engineMs: 8000, deliveryMs: 800, hasDevice: true }), ['restart']);
  });
  it('reconnects the phone when delivery is long, only for one phone', () => {
    assert.deepEqual(planDelayFix({ queuedMs: 0, engineMs: 3000, deliveryMs: 6000, hasDevice: true }), ['reconnect']);
    assert.deepEqual(planDelayFix({ queuedMs: 0, engineMs: 3000, deliveryMs: 6000, hasDevice: false }), ['jump']);
  });
  it('starts a language whose engine is down', () => {
    assert.deepEqual(planDelayFix({ engineDown: true, queuedMs: 0, engineMs: null, deliveryMs: null, hasDevice: false }), ['restart']);
  });
  it('combines remedies, and always does something', () => {
    assert.deepEqual(planDelayFix({ queuedMs: 9000, engineMs: 7000, deliveryMs: 3000, hasDevice: true }), ['jump', 'restart', 'reconnect']);
    assert.deepEqual(planDelayFix({ queuedMs: null, engineMs: null, deliveryMs: null, hasDevice: true }), ['jump', 'reconnect']);
  });
});
