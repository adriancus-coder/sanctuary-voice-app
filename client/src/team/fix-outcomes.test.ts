/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { OutcomeStore, SHOW_MS } from './fix-outcomes.ts';

describe('fix outcomes', () => {
  it('reaches a button that mounted after the fix was sent (the row replaced by a reconnect)', () => {
    const store = new OutcomeStore(() => 0);
    const unsubscribeOld = store.subscribe(() => undefined); // the tapped row
    unsubscribeOld(); // removed by the reconnect before the answer arrives
    let seen: string | null = null;
    store.subscribe(() => {
      seen = store.get('device:ABCD')?.text ?? null; // the replacement row
    });
    store.set('device:ABCD', 'telefonul reconectat', false);
    assert.equal(seen, 'telefonul reconectat');
  });

  it('expires after the display time', () => {
    let now = 0;
    const store = new OutcomeStore(() => now);
    store.set('language:en', 'am sărit la live', false);
    now = SHOW_MS - 1;
    assert.ok(store.get('language:en'));
    now = SHOW_MS;
    assert.equal(store.get('language:en'), null);
  });

  it('stops notifying after unsubscribe', () => {
    const store = new OutcomeStore(() => 0);
    let calls = 0;
    const off = store.subscribe(() => {
      calls += 1;
    });
    store.set('k', 'a', false);
    off();
    store.set('k', 'b', false);
    assert.equal(calls, 1);
  });
});
