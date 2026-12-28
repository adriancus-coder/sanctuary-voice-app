import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { installWay, stillDismissed, wakeLockIgnored, type InstallFacts } from './install.ts';

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IN_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22G86 [FBAN/FBIOS]';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const facts = (over: Partial<InstallFacts>): InstallFacts => ({ userAgent: SAFARI, touchPoints: 5, installed: false, canPrompt: false, ...over });

describe('PWA-INSTALL: how the page gets on the home screen', () => {
  it('shows the steps on iPhone and iPad, not inside another app', () => {
    assert.equal(installWay(facts({})), 'steps');
    assert.equal(installWay(facts({ userAgent: MAC })), 'steps');
    assert.equal(installWay(facts({ userAgent: IN_APP })), null);
    assert.equal(installWay(facts({ userAgent: MAC, touchPoints: 0 })), null);
  });

  it('offers the button on Android only once the browser can install', () => {
    const android = { userAgent: ANDROID };
    assert.equal(installWay(facts(android)), null);
    assert.equal(installWay(facts({ ...android, canPrompt: true })), 'prompt');
  });

  it('offers nothing inside the installed app', () => {
    assert.equal(installWay(facts({ installed: true })), null);
    assert.equal(installWay(facts({ userAgent: ANDROID, installed: true, canPrompt: true })), null);
  });

  it('"not now" holds for 30 days', () => {
    const day = 24 * 60 * 60 * 1000;
    assert.equal(stillDismissed(null, 100 * day), false);
    assert.equal(stillDismissed('junk', 100 * day), false);
    assert.equal(stillDismissed(String(80 * day), 100 * day), true);
    assert.equal(stillDismissed(String(60 * day), 100 * day), false);
  });

  it('knows the home-screen apps whose wake lock does nothing', () => {
    assert.equal(wakeLockIgnored(SAFARI.replace('18_6', '17_5'), true), true);
    assert.equal(wakeLockIgnored(SAFARI.replace('18_6', '18_3'), true), true);
    assert.equal(wakeLockIgnored(SAFARI, true), false);
    assert.equal(wakeLockIgnored(SAFARI.replace('18_6', '17_5'), false), false);
    assert.equal(wakeLockIgnored(ANDROID, true), false);
  });
});
