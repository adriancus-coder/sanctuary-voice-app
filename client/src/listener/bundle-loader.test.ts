import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BundleLoader, bundleRetryDelay } from './bundle-loader.ts';
import type { Bundle } from './api.ts';

function harness() {
  const applied: Bundle[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const answers = new Map<string, (() => Promise<Bundle>)[]>();
  const loader = new BundleLoader({
    fetch: (lang) => {
      const next = answers.get(lang)?.shift();
      return next ? next() : Promise.reject(new Error('offline'));
    },
    apply: (b) => applied.push(b),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => undefined,
  });
  const answer = (lang: string, b: () => Promise<Bundle>) => {
    answers.set(lang, [...(answers.get(lang) ?? []), b]);
  };
  const runTimers = async () => {
    const due = timers.splice(0);
    for (const t of due) t.fn();
    await new Promise((r) => setImmediate(r));
  };
  return { loader, applied, timers, answer, runTimers };
}

const es: Bundle = { lang: 'es', dir: 'ltr', strings: { live: 'En directo' } };
const ro: Bundle = { lang: 'ro', dir: 'ltr', strings: { live: 'În direct' } };

describe('BundleLoader (the whole app follows the chosen language)', () => {
  it('swaps to the new language as soon as its strings arrive', async () => {
    const h = harness();
    h.answer('es', () => Promise.resolve(es));
    assert.equal(await h.loader.load('es'), true);
    assert.deepEqual(h.applied, [es]);
    assert.equal(h.timers.length, 0);
  });

  it('keeps what is on screen when the request fails, and retries by itself', async () => {
    const h = harness();
    assert.equal(await h.loader.load('es'), false);
    assert.deepEqual(h.applied, []);
    assert.equal(h.timers[0]?.ms, bundleRetryDelay(0));
    h.answer('es', () => Promise.resolve(es));
    await h.runTimers();
    assert.deepEqual(h.applied, [es]);
  });

  it('shows the English stand-in while pending and swaps when the translation is ready', async () => {
    const h = harness();
    const english: Bundle = {
      lang: 'sw',
      dir: 'ltr',
      strings: { live: 'Live' },
      pending: true,
    };
    const swahili: Bundle = {
      lang: 'sw',
      dir: 'ltr',
      strings: { live: 'Mubashara' },
      pending: false,
    };
    h.answer('sw', () => Promise.resolve(english));
    h.answer('sw', () => Promise.resolve(english));
    h.answer('sw', () => Promise.resolve(swahili));
    await h.loader.load('sw');
    await h.runTimers();
    await h.runTimers();
    assert.deepEqual(
      h.applied.map((b) => b.strings['live']),
      ['Live', 'Live', 'Mubashara'],
    );
    assert.equal(h.timers.length, 0, 'stops asking once ready');
  });

  it('ignores a late answer for a language the listener already left', async () => {
    const h = harness();
    let release: (b: Bundle) => void = () => undefined;
    h.answer('es', () => new Promise<Bundle>((r) => (release = r)));
    h.answer('ro', () => Promise.resolve(ro));
    const slow = h.loader.load('es');
    await h.loader.load('ro');
    release(es);
    assert.equal(await slow, false);
    assert.deepEqual(h.applied, [ro]);
    assert.equal(h.loader.wanted, 'ro');
  });

  it('waits longer between tries, up to 30 s', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 10].map(bundleRetryDelay), [2000, 4000, 8000, 16000, 30000, 30000]);
  });
});
