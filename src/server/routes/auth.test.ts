import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';

/** A tiny cookie jar so a sequence of inject() calls behaves like one browser. */
function makeJar() {
  const store = new Map<string, string>();
  return {
    capture(res: LightMyRequestResponse): void {
      for (const c of res.cookies as { name: string; value: string }[]) {
        if (c.value === '') store.delete(c.name);
        else store.set(c.name, c.value);
      }
    },
    header(): string {
      return [...store].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

async function post(app: FastifyInstance, jar: ReturnType<typeof makeJar>, url: string, payload: object): Promise<LightMyRequestResponse> {
  const res = await app.inject({ method: 'POST', url, payload, headers: { cookie: jar.header() } });
  jar.capture(res);
  return res;
}
async function get(app: FastifyInstance, jar: ReturnType<typeof makeJar>, url: string): Promise<LightMyRequestResponse> {
  const res = await app.inject({ method: 'GET', url, headers: { cookie: jar.header() } });
  jar.capture(res);
  return res;
}

const OWNER = { churchName: 'Biserica Emanuel', email: 'owner@emanuel.ro', displayName: 'Ana', password: 'owner-password-1' };

async function firstRun(t: TestApp, jar: ReturnType<typeof makeJar>) {
  return post(t.app, jar, '/api/auth/first-run', OWNER);
}

function tokenFromEmail(text: string): string {
  const m = /token=([^\s&"]+)/.exec(text);
  assert.ok(m, 'email should carry a token link');
  return decodeURIComponent(m[1] ?? '');
}

describe('auth: first run and sign-in', () => {
  it('reports first run, creates the owner, then no longer needs setup', async () => {
    const t = await freshApp();
    const jar = makeJar();
    const before = await get(t.app, jar, '/api/auth/state');
    assert.equal(before.json<{ needsFirstRun: boolean }>().needsFirstRun, true);

    const created = await firstRun(t, jar);
    assert.equal(created.statusCode, 201);
    assert.equal(created.json<{ account: { role: string } }>().account.role, 'owner');

    const me = await get(t.app, jar, '/api/auth/me');
    assert.equal(me.statusCode, 200);
    const state = await get(t.app, jar, '/api/auth/state');
    assert.equal(state.json<{ needsFirstRun: boolean }>().needsFirstRun, false);
    await t.app.close();
  });

  it('refuses a second first run', async () => {
    const t = await freshApp();
    const jar = makeJar();
    await firstRun(t, jar);
    const again = await post(t.app, makeJar(), '/api/auth/first-run', { ...OWNER, email: 'x@y.co' });
    assert.equal(again.statusCode, 409);
    await t.app.close();
  });

  it('signs in with the right password only', async () => {
    const t = await freshApp();
    await firstRun(t, makeJar());
    const bad = await post(t.app, makeJar(), '/api/auth/sign-in', { email: OWNER.email, password: 'wrong' });
    assert.equal(bad.statusCode, 401);
    const good = await post(t.app, makeJar(), '/api/auth/sign-in', { email: OWNER.email, password: OWNER.password });
    assert.equal(good.statusCode, 200);
    await t.app.close();
  });

  it('signs out and then rejects authenticated requests', async () => {
    const t = await freshApp();
    const jar = makeJar();
    await firstRun(t, jar);
    await post(t.app, jar, '/api/auth/sign-out', {});
    const me = await get(t.app, jar, '/api/auth/me');
    assert.equal(me.statusCode, 401);
    await t.app.close();
  });
});

describe('auth: password reset', () => {
  it('emails a reset link, confirms it, and the new password works', async () => {
    const t = await freshApp();
    await firstRun(t, makeJar());
    const req = await post(t.app, makeJar(), '/api/auth/password-reset/request', { email: OWNER.email });
    assert.equal(req.statusCode, 200);
    const mail = t.mailer.lastTo(OWNER.email);
    assert.ok(mail, 'a reset email should be queued');
    const token = tokenFromEmail(mail.text);
    const confirm = await post(t.app, makeJar(), '/api/auth/password-reset/confirm', { token, password: 'brand-new-password' });
    assert.equal(confirm.statusCode, 200);
    const signIn = await post(t.app, makeJar(), '/api/auth/sign-in', { email: OWNER.email, password: 'brand-new-password' });
    assert.equal(signIn.statusCode, 200);
    await t.app.close();
  });

  it('answers the same for an unknown email and sends nothing', async () => {
    const t = await freshApp();
    await firstRun(t, makeJar());
    const req = await post(t.app, makeJar(), '/api/auth/password-reset/request', { email: 'nobody@nowhere.co' });
    assert.equal(req.statusCode, 200);
    assert.equal(t.mailer.lastTo('nobody@nowhere.co'), undefined);
    await t.app.close();
  });
});

describe('auth: passkeys', () => {
  it('registers a passkey while signed in and then signs in with it', async () => {
    const t = await freshApp();
    const jar = makeJar();
    await firstRun(t, jar);

    const opts = await post(t.app, jar, '/api/auth/passkeys/options', {});
    assert.equal(opts.statusCode, 200);
    const reg = await post(t.app, jar, '/api/auth/passkeys', { response: { id: 'cred-1' }, name: 'iPhone' });
    assert.equal(reg.statusCode, 201);
    const list = await get(t.app, jar, '/api/auth/passkeys');
    assert.equal(list.json<{ passkeys: unknown[] }>().passkeys.length, 1);

    // Fresh browser: sign in with the passkey alone.
    const jar2 = makeJar();
    const authOpts = await post(t.app, jar2, '/api/auth/passkeys/auth/options', {});
    assert.equal(authOpts.statusCode, 200);
    const auth = await post(t.app, jar2, '/api/auth/passkeys/auth', { response: { id: 'cred-1' } });
    assert.equal(auth.statusCode, 200);
    const me = await get(t.app, jar2, '/api/auth/me');
    assert.equal(me.statusCode, 200);
    await t.app.close();
  });
});
