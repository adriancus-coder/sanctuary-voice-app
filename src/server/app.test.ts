import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from './test-support.ts';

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
});
