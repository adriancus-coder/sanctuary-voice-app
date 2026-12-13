import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { confirmNeeded, headphoneReport, soundHeld } from './headphones.ts';

describe('the headphones rule', () => {
  it('holds the sound only in the installed app, with the rule on and no headphones', () => {
    assert.equal(soundHeld({ inApp: true, required: true, connected: false }), true);
    assert.equal(soundHeld({ inApp: true, required: true, connected: true }), false);
    // The church turned the rule off.
    assert.equal(soundHeld({ inApp: true, required: false, connected: false }), false);
    // An app that cannot tell is never held back.
    assert.equal(soundHeld({ inApp: true, required: true, connected: null }), false);
  });

  it('never holds the sound or reports a state in a browser', () => {
    for (const connected of [true, false, null]) {
      assert.equal(soundHeld({ inApp: false, required: true, connected }), false);
      assert.deepEqual(headphoneReport({ inApp: false, required: true, connected }, true), {});
    }
  });

  it('tells the team the state, and whether it is what keeps the sound off', () => {
    assert.deepEqual(headphoneReport({ inApp: true, required: true, connected: true }, true), { headphones: true, heldForHeadphones: false });
    assert.deepEqual(headphoneReport({ inApp: true, required: true, connected: false }, true), { headphones: false, heldForHeadphones: true });
    // Reading only, no sound asked for: no headphones is a fact, not a problem.
    assert.deepEqual(headphoneReport({ inApp: true, required: true, connected: false }, false), { headphones: false, heldForHeadphones: false });
    assert.deepEqual(headphoneReport({ inApp: true, required: false, connected: false }, true), { headphones: false, heldForHeadphones: false });
    assert.deepEqual(headphoneReport({ inApp: true, required: true, connected: null }, true), {});
  });

  it('asks a browser to confirm headphones once, only with the rule on', () => {
    assert.equal(confirmNeeded({ inApp: false, required: true, connected: null }, false), true);
    assert.equal(confirmNeeded({ inApp: false, required: true, connected: null }, true), false);
    assert.equal(confirmNeeded({ inApp: false, required: false, connected: null }, false), false);
    // The installed app reads the headphones instead of asking.
    assert.equal(confirmNeeded({ inApp: true, required: true, connected: false }, false), false);
  });
});
