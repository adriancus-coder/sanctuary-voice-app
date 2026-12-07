import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';

function makeJar() {
  const store = new Map<string, string>();
  return {
    capture(res: LightMyRequestResponse): void {
      for (const c of res.cookies as { name: string; value: string }[]) {
        if (c.value === '') store.delete(c.name);
        else store.set(c.name, c.value);
      }
    },
    header: () => [...store].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

const OWNER = { churchName: 'Betania', email: 'owner@betania.no', displayName: 'Noah', password: 'owner-password-1' };

async function ownerSession(t: TestApp) {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  return jar;
}
function tokenFromEmail(text: string): string {
  const m = /token=([^\s&"]+)/.exec(text);
  assert.ok(m);
  return decodeURIComponent(m[1] ?? '');
}

describe('team: invitations', () => {
  it('owner invites an operator who accepts and joins the team', async () => {
    const t = await freshApp();
    const owner = await ownerSession(t);

    const invite = await inj(t.app, owner, 'POST', '/api/team/invitations', { email: 'op@betania.no', role: 'operator' });
    assert.equal(invite.statusCode, 201);
    assert.equal(invite.json<{ emailed: boolean }>().emailed, true);

    const mail = t.mailer.lastTo('op@betania.no');
    assert.ok(mail);
    const token = tokenFromEmail(mail.text);

    const lookup = await inj(t.app, makeJar(), 'GET', `/api/auth/invitations/${token}`);
    assert.equal(lookup.statusCode, 200);
    assert.equal(lookup.json<{ role: string }>().role, 'operator');

    const opJar = makeJar();
    const accept = await inj(t.app, opJar, 'POST', `/api/auth/invitations/${token}/accept`, { displayName: 'Eli', password: 'operator-password-1' });
    assert.equal(accept.statusCode, 201);

    const members = await inj(t.app, owner, 'GET', '/api/team/members');
    assert.equal(members.json<{ members: unknown[] }>().members.length, 2);

    // The operator cannot invite others.
    const forbidden = await inj(t.app, opJar, 'POST', '/api/team/invitations', { email: 'x@y.co', role: 'operator' });
    assert.equal(forbidden.statusCode, 403);
    await t.app.close();
  });

  it('rejects an invitation token once used', async () => {
    const t = await freshApp();
    const owner = await ownerSession(t);
    await inj(t.app, owner, 'POST', '/api/team/invitations', { email: 'op2@betania.no', role: 'operator' });
    const token = tokenFromEmail(t.mailer.lastTo('op2@betania.no')?.text ?? '');
    await inj(t.app, makeJar(), 'POST', `/api/auth/invitations/${token}/accept`, { displayName: 'Eli', password: 'operator-password-1' });
    const again = await inj(t.app, makeJar(), 'GET', `/api/auth/invitations/${token}`);
    assert.equal(again.statusCode, 404);
    await t.app.close();
  });
});

describe('team: roles and the last owner', () => {
  it('protects the last owner from demotion and from being disabled', async () => {
    const t = await freshApp();
    const owner = await ownerSession(t);
    const me = await inj(t.app, owner, 'GET', '/api/auth/me');
    const myId = me.json<{ account: { id: string } }>().account.id;

    const demote = await inj(t.app, owner, 'PATCH', `/api/team/members/${myId}`, { role: 'operator' });
    assert.equal(demote.statusCode, 409);
    assert.equal(demote.json<{ error: { code: string } }>().error.code, 'last_owner');

    const disable = await inj(t.app, owner, 'PATCH', `/api/team/members/${myId}`, { disabled: true });
    assert.equal(disable.statusCode, 409);
    await t.app.close();
  });

  it('owner revokes a member’s sessions', async () => {
    const t = await freshApp();
    const owner = await ownerSession(t);
    await inj(t.app, owner, 'POST', '/api/team/invitations', { email: 'op3@betania.no', role: 'operator' });
    const token = tokenFromEmail(t.mailer.lastTo('op3@betania.no')?.text ?? '');
    const opJar = makeJar();
    const accept = await inj(t.app, opJar, 'POST', `/api/auth/invitations/${token}/accept`, { displayName: 'Mara', password: 'operator-password-1' });
    const opId = accept.json<{ account: { id: string } }>().account.id;

    // Operator is signed in...
    assert.equal((await inj(t.app, opJar, 'GET', '/api/auth/me')).statusCode, 200);
    // ...until the owner revokes their sessions.
    const revoke = await inj(t.app, owner, 'POST', `/api/team/members/${opId}/revoke-sessions`, {});
    assert.equal(revoke.statusCode, 200);
    assert.equal((await inj(t.app, opJar, 'GET', '/api/auth/me')).statusCode, 401);
    await t.app.close();
  });
});

describe('team: the permanent QR', () => {
  it('gives the church’s fixed address as a QR, with a listen line per event language', async () => {
    const t = await freshApp();
    const owner = await ownerSession(t);
    await t.app.inject({ method: 'PUT', url: '/api/team/languages', headers: { cookie: owner.header() }, payload: { languages: [{ code: 'nb' }, { code: 'ru' }] } });

    const res = await inj(t.app, owner, 'GET', '/api/team/qr');
    assert.equal(res.statusCode, 200);
    const qr = res.json<{ url: string; address: string; svg: string; church: { slug: string }; lines: { code: string; line: string }[] }>();
    assert.ok(qr.url.endsWith(`/${qr.church.slug}`));
    assert.ok(!qr.address.startsWith('http'));
    assert.ok(qr.svg.startsWith('<svg'));
    assert.deepEqual(
      qr.lines.map((l) => l.code),
      ['nb', 'ru'],
    );
    assert.ok(qr.lines.every((l) => l.line.length > 0));

    // The same address every time: it is what gets printed.
    assert.equal((await inj(t.app, owner, 'GET', '/api/team/qr')).json<{ url: string }>().url, qr.url);
    // Team only.
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/team/qr' })).statusCode, 401);
    await t.app.close();
  });
});
