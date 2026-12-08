import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveHealth, describeDevice } from './listener-health.ts';

describe('deriveHealth', () => {
  it('is "opened" with nothing known before the phone reports', () => {
    assert.deepEqual(deriveHealth(null), { status: 'opened', weak: false, audioOk: null, lowBandwidth: false, device: null, app: null, headphones: null, heldForHeadphones: false });
  });

  it('names what the person is doing', () => {
    assert.equal(deriveHealth({ visible: true, playing: false, text: false }).status, 'opened');
    assert.equal(deriveHealth({ visible: true, playing: true, text: false }).status, 'listening');
    assert.equal(deriveHealth({ visible: true, playing: true, text: true }).status, 'listening-reading');
    assert.equal(deriveHealth({ visible: true, playing: false, text: true }).status, 'reading');
    assert.equal(deriveHealth({ visible: false, playing: false, text: true }).status, 'away');
    // Screen locked with sound still on: the person is listening, not gone.
    assert.equal(deriveHealth({ visible: false, playing: true, text: true }).status, 'listening');
  });

  it('reports audio health only while sound is on', () => {
    assert.equal(deriveHealth({ playing: true, audioOk: true }).audioOk, true);
    assert.equal(deriveHealth({ playing: true, audioOk: false }).audioOk, false);
    assert.equal(deriveHealth({ playing: false, audioOk: true }).audioOk, null);
  });

  it('carries the weak-connection flag and the device label', () => {
    const h = deriveHealth({ weak: true, lowBandwidth: true, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', app: 'web 0.0.1' });
    assert.equal(h.weak, true);
    assert.equal(h.lowBandwidth, true);
    assert.equal(h.device, 'Android 14 · Chrome 131');
    assert.equal(h.app, 'web 0.0.1');
  });

  it('knows about headphones only from the installed app', () => {
    const none = deriveHealth({ app: 'app 1.0.0', headphones: false, heldForHeadphones: true });
    assert.equal(none.headphones, false);
    assert.equal(none.heldForHeadphones, true);
    const waiting = deriveHealth({ app: 'app 1.0.0', headphones: false, heldForHeadphones: false });
    assert.equal(waiting.headphones, false);
    assert.equal(waiting.heldForHeadphones, false);
    const wearing = deriveHealth({ app: 'app 1.0.0', headphones: true, heldForHeadphones: true });
    assert.equal(wearing.headphones, true);
    assert.equal(wearing.heldForHeadphones, false);
    // The app could not tell: no state.
    assert.equal(deriveHealth({ app: 'app 1.0.0' }).headphones, null);
    // A browser has no headphone state at all, whatever it sends.
    const browser = deriveHealth({ app: 'web 1.0.0', headphones: false, heldForHeadphones: true });
    assert.equal(browser.headphones, null);
    assert.equal(browser.heldForHeadphones, false);
    assert.equal(deriveHealth({ headphones: false }).headphones, null);
  });
});

describe('describeDevice', () => {
  const cases: [string, string][] = [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'iPhone iOS 17 · Safari 17'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1', 'iPhone iOS 17 · Chrome 126'],
    ['Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36', 'Android 13 · Samsung Internet 25'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0', 'Windows · Firefox 128'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8 wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 SanctuaryVoice/1.2.0', 'Android 14 · Sanctuary Voice 1.2.0'],
    ['', 'Unknown device'],
  ];
  for (const [ua, label] of cases) {
    it(`reads ${label}`, () => {
      assert.equal(describeDevice(ua), label);
    });
  }
});
