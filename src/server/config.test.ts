import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError } from './config.ts';

const base = { NODE_ENV: 'test', COOKIE_SECRET: 'x'.repeat(16) };

describe('loadConfig', () => {
  it('applies defaults', () => {
    const c = loadConfig(base);
    assert.equal(c.port, 8080);
    assert.equal(c.host, '0.0.0.0');
    assert.equal(c.rpId, 'sanctuaryvoice.com');
    assert.equal(c.publicBaseUrl, 'http://localhost:8080');
    assert.equal(c.features.liveAudio, false);
    assert.equal(c.features.email, false);
    assert.equal(c.features.engine, false);
  });

  it('coerces and validates PORT', () => {
    assert.equal(loadConfig({ ...base, PORT: '3000' }).port, 3000);
    assert.throws(() => loadConfig({ ...base, PORT: 'nope' }), ConfigError);
    assert.throws(() => loadConfig({ ...base, PORT: '70000' }), ConfigError);
  });

  it('strips a trailing slash from PUBLIC_BASE_URL', () => {
    assert.equal(loadConfig({ ...base, PUBLIC_BASE_URL: 'https://next.sanctuaryvoice.com/' }).publicBaseUrl, 'https://next.sanctuaryvoice.com');
  });

  it('treats a blank value as not set', () => {
    const c = loadConfig({ ...base, LIVEKIT_URL: '', LIVEKIT_API_KEY: ' ', LIVEKIT_API_SECRET: '', GOOGLE_API_KEY: '', RESEND_API_KEY: '', ANDROID_APK_URL: '', PUBLIC_BASE_URL: '' });
    assert.equal(c.features.liveAudio, false);
    assert.equal(c.features.engine, false);
    assert.equal(c.features.email, false);
    assert.equal(c.android.apkUrl, null);
    assert.equal(c.publicBaseUrl, 'http://localhost:8080');
    assert.throws(() => loadConfig({ NODE_ENV: 'production', COOKIE_SECRET: '' }), ConfigError);
  });

  it('requires a cookie secret in production', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), ConfigError);
  });

  it('generates a cookie secret in development', () => {
    const c = loadConfig({ NODE_ENV: 'development' });
    assert.ok(c.cookieSecret.length >= 16);
  });

  it('enables liveAudio only when all LiveKit vars are present', () => {
    const c = loadConfig({ ...base, LIVEKIT_URL: 'wss://x', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' });
    assert.equal(c.features.liveAudio, true);
    assert.equal(c.livekit?.apiKey, 'k');
  });

  it('rejects a partial LiveKit configuration', () => {
    assert.throws(() => loadConfig({ ...base, LIVEKIT_URL: 'wss://x' }), ConfigError);
  });

  it('prefers GOOGLE_API_KEY over GEMINI_API_KEY', () => {
    const c = loadConfig({ ...base, GEMINI_API_KEY: 'a', GOOGLE_API_KEY: 'b' });
    assert.equal(c.gemini?.apiKey, 'b');
    assert.equal(c.features.engine, true);
  });
});
