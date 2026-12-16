import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { androidAppOrigin, createWebAuthnService } from './webauthn.ts';

test('the Android app is named by its signing certificate, base64url', () => {
  const certificate = createHash('sha256').update('a signing certificate').digest();
  const fingerprint = (certificate.toString('hex').toUpperCase().match(/../g) ?? []).join(':');

  const origin = androidAppOrigin(fingerprint);
  assert.equal(origin, `android:apk-key-hash:${certificate.toString('base64url')}`);
  assert.doesNotMatch(origin, /[+/=]/, 'base64url, without padding');
});

test('passkeys are accepted from the site, and from the app only when its fingerprint is set', () => {
  const site = createWebAuthnService({ rpId: 'example.com', origins: ['https://example.com'] });
  assert.deepEqual(site.origins, ['https://example.com']);

  const fingerprint = Array.from({ length: 32 }, () => '00').join(':');
  const withApp = createWebAuthnService({ rpId: 'example.com', origins: ['https://example.com'], androidFingerprints: [fingerprint] });
  assert.deepEqual(withApp.origins, ['https://example.com', `android:apk-key-hash:${'A'.repeat(43)}`]);
});
