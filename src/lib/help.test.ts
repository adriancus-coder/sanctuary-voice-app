import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { helpSteps, HELP_ACTIONS, type HelpView } from './help.ts';

const fine: HelpView = { connected: true, running: true, songPaused: false, muted: false, capped: false, languageActive: true, heldForHeadphones: false, playing: true, weak: false, showText: false, languages: 3 };

describe('helpSteps', () => {
  it('starts with the connection when the phone is offline', () => {
    const steps = helpSteps('noSound', { ...fine, connected: false });
    assert.deepEqual(steps.slice(0, 2), ['offline', 'reconnect']);
    assert.equal(steps.filter((s) => s === 'reconnect').length, 1);
  });

  it('explains a service that has not started before any action', () => {
    assert.equal(helpSteps('noSound', { ...fine, running: false })[0], 'notStarted');
  });

  it('explains a song, the speaker speaking your language, and a capped language', () => {
    assert.equal(helpSteps('noSound', { ...fine, songPaused: true })[0], 'song');
    assert.equal(helpSteps('noSound', { ...fine, muted: true })[0], 'speakerYours');
    const capped = helpSteps('noSound', { ...fine, capped: true, languageActive: false });
    assert.equal(capped[0], 'waitingPlace');
    assert.ok(!capped.includes('langStarting'));
  });

  it('offers to start the sound only when it is not playing, and never past the headphones rule', () => {
    assert.ok(!helpSteps('noSound', fine).includes('startSound'));
    assert.equal(helpSteps('noSound', { ...fine, playing: false })[0], 'startSound');
    const held = helpSteps('noSound', { ...fine, playing: false, heldForHeadphones: true });
    assert.equal(held[0], 'connectHeadphones');
    assert.ok(!held.includes('startSound') && !held.includes('testTone'));
  });

  it('ends no-sound with reconnect, then reload', () => {
    const steps = helpSteps('noSound', fine);
    assert.deepEqual(steps.slice(-2), ['reconnect', 'reload']);
  });

  it('offers another language only when the church has one', () => {
    assert.deepEqual(helpSteps('language', fine), ['changeLanguage']);
    assert.deepEqual(helpSteps('language', { ...fine, languages: 1 }), []);
  });

  it('offers the text only when it is off', () => {
    assert.ok(helpSteps('text', fine).includes('showText'));
    assert.ok(!helpSteps('text', { ...fine, showText: true }).includes('showText'));
  });

  it('names the weak connection when the sound cuts out', () => {
    assert.equal(helpSteps('cutting', { ...fine, weak: true })[0], 'weak');
    assert.ok(!helpSteps('cutting', fine).includes('weak'));
  });

  it('has no steps for "other": the person writes to the team', () => {
    assert.deepEqual(helpSteps('other', fine), []);
  });

  it('only the steps with a button count as actions', () => {
    assert.ok(HELP_ACTIONS.has('reconnect'));
    assert.ok(!HELP_ACTIONS.has('volume'));
  });
});
