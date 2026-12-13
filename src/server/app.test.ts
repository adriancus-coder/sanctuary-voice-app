import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from './test-support.ts';
import { loggedUrl } from './app.ts';

describe('loggedUrl', () => {
  it('keeps the path and drops the query and anything that works as a key', () => {
    assert.equal(loggedUrl('/team/invite?token=abcDEF123456789012345678'), '/team/invite');
    assert.equal(loggedUrl('/api/auth/invitations/sSOuXVhJvC03c9qU9fDCR6SwXXuMz5o5SbU2XbltEJc'), '/api/auth/invitations/:key');
    assert.equal(loggedUrl('/api/auth/invitations/sSOuXVhJvC03c9qU9fDCR6SwXXuMz5o5SbU2XbltEJc/accept'), '/api/auth/invitations/:key/accept');
    assert.equal(loggedUrl('/api/churches/betel/songs/0123456789abcdef0123456789abcdef/en'), '/api/churches/betel/songs/:key/en');
    assert.equal(loggedUrl('/api/churches/biserica-filadelfia'), '/api/churches/biserica-filadelfia');
    assert.equal(loggedUrl('/health'), '/health');
  });
});

describe('app', () => {
  it('serves /health as ok with features', async () => {
    const { app } = await freshApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ status: string; db: string; version: string; features: Record<string, boolean> }>();
    assert.equal(body.status, 'ok');
    assert.equal(body.db, 'ok');
    assert.ok(body.version.length > 0);
    assert.equal(typeof body.features['liveAudio'], 'boolean');
    await app.close();
  });

  it('answers unknown routes with a structured 404', async () => {
    const { app } = await freshApp();
    const res = await app.inject({ method: 'GET', url: '/does-not-exist' });
    assert.equal(res.statusCode, 404);
    const body = res.json<{ error: { code: string } }>();
    assert.equal(body.error.code, 'not_found');
    await app.close();
  });

  it('sends basic security headers', async () => {
    const { app } = await freshApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.equal(res.headers['content-security-policy'], "frame-ancestors 'self'");
    assert.equal(res.headers['strict-transport-security'], undefined); // production only
    await app.close();
  });
});
