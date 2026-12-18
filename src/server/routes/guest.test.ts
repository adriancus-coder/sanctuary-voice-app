/**
 * ROLE-GUEST: a guest (Oaspete) may look, not change anything. Every action is
 * refused on the server with the code `guest`; what a guest may see answers.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import Database from 'better-sqlite3';
import { freshApp, type TestApp } from '../test-support.ts';
import { hashPassword } from '../auth/password.ts';
import { migrate, MIGRATIONS } from '../db/migrations.ts';

const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const PASSWORD = 'guest-password-12';

/** A church with its owner, and a guest made as the account sign-in makes one; both signed in. */
async function setup(): Promise<{ t: TestApp; owner: string; guest: string; guestId: string; slug: string }> {
  const t = await freshApp();
  const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
  const owner = `sv_session=${first.cookies[0]?.value ?? ''}`;
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]);
  const made = t.ctx.accounts.createFromAccount({ churchId: church.id, email: 'guest@example.org', displayName: 'Gina', sub: 'sub-gina' });
  // A password only so this test can sign her in without the account service.
  t.ctx.accounts.setPassword(made.id, await hashPassword(PASSWORD));
  const signedIn = await t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: 'guest@example.org', password: PASSWORD } });
  assert.equal(signedIn.statusCode, 200);
  return { t, owner, guest: `sv_session=${signedIn.cookies[0]?.value ?? ''}`, guestId: made.id, slug: church.slug };
}

/** Every action a guest may not take: [method, url, body]. */
const FORBIDDEN: readonly [string, string, object?][] = [
  ['POST', '/api/live/start', {}],
  ['POST', '/api/live/stop', {}],
  ['POST', '/api/live/song-pause', { paused: true }],
  ['GET', '/api/live/operator-token'],
  ['GET', '/api/live/monitor-token?language=en'],
  ['GET', '/api/live/listeners'],
  ['GET', '/api/live/history'],
  ['GET', '/api/live/status'],
  ['POST', '/api/live/events', { kind: 'op_reconnecting' }],
  ['GET', '/api/live/signals'],
  ['POST', '/api/live/signals/prepare', {}],
  ['POST', '/api/live/signals/start', {}],
  ['POST', '/api/live/signals/start/cancel', {}],
  ['POST', '/api/live/broadcast', { text: 'x' }],
  ['POST', '/api/live/message', { text: 'x', device: 'ABCD' }],
  ['POST', '/api/live/command', { device: 'ABCD', command: 'reconnect' }],
  ['POST', '/api/live/command-all', { command: 'reconnect' }],
  ['POST', '/api/live/fix-delay', { device: 'ABCD' }],
  ['POST', '/api/live/listeners/ABCD/resolve', {}],
  ['GET', '/api/live/listeners/ABCD'],
  ['PUT', '/api/live/listeners/ABCD/name', { name: 'x' }],
  ['GET', '/api/live/blocked'],
  ['POST', '/api/live/block', { device: 'ABCD', blocked: true }],
  ['POST', '/api/team/languages', { code: 'de' }],
  ['PUT', '/api/team/languages', { languages: [{ code: 'de' }] }],
  ['GET', '/api/team/settings'],
  ['PATCH', '/api/team/settings', { pauseAtSongs: false }],
  ['GET', '/api/team/usage'],
  ['GET', '/api/team/members'],
  ['PATCH', '/api/team/members/acc_x', { role: 'owner' }],
  ['POST', '/api/team/members/acc_x/revoke-sessions', {}],
  ['DELETE', '/api/team/members/acc_x/passkeys'],
  ['GET', '/api/team/newcomers'],
  ['POST', '/api/team/newcomers/seen', {}],
  ['POST', '/api/team/invitations', { email: 'x@example.org', role: 'operator' }],
  ['GET', '/api/team/invitations'],
  ['PATCH', '/api/team/church', { name: 'X' }],
  ['POST', '/api/team/glossary', { forms: { ro: 'Har', en: 'Grace' } }],
  ['PUT', '/api/team/glossary/g_x', { forms: { ro: 'Har', en: 'Grace' } }],
  ['DELETE', '/api/team/glossary/g_x'],
  ['POST', '/api/team/glossary/starter', {}],
  ['GET', '/api/team/bridge'],
  ['PATCH', '/api/team/bridge', { sendText: false }],
  ['POST', '/api/team/bridge/connect-code', {}],
  ['POST', '/api/team/bridge/disconnect', {}],
  ['POST', '/api/team/bridge/unpair', {}],
  ['POST', '/api/bridge/pair-code', {}],
  ['GET', '/api/team/line-out'],
  ['POST', '/api/team/line-out/reset', {}],
];

describe('ROLE-GUEST', () => {
  it('ROLE-GUEST-01 every action a guest may not take is refused on the server, with a clear answer', async () => {
    const { t, guest } = await setup();
    const allowedAnyway: string[] = [];
    for (const [method, url, payload] of FORBIDDEN) {
      const res = await t.app.inject({ method: method as 'GET', url, headers: { cookie: guest }, ...(payload !== undefined ? { payload } : {}) });
      if (res.statusCode !== 403) {
        allowedAnyway.push(`${method} ${url} → ${String(res.statusCode)}`);
        continue;
      }
      const code = res.json<{ error: { code: string; message: string } }>().error.code;
      assert.ok(code === 'guest' || code === 'forbidden', `${method} ${url}: ${code}`);
    }
    assert.deepEqual(allowedAnyway, []);
    const one = await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie: guest } });
    assert.deepEqual(one.json(), { error: { code: 'guest', message: 'You are a guest: you can look, not change anything. Ask a church admin for a role.' } });
    assert.equal(t.ctx.live.isRunning(t.ctx.churches.list()[0]?.id ?? ''), false);
    await t.app.close();
  });

  it('ROLE-GUEST-02 a guest sees the state, the listener count, the languages, the address and QR and the glossary', async () => {
    const { t, guest, owner } = await setup();
    const added = await t.app.inject({ method: 'POST', url: '/api/team/glossary', headers: { cookie: owner }, payload: { forms: { ro: 'Har', en: 'Grace' } } });
    assert.equal(added.statusCode, 201);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: guest } });
    assert.equal(me.json<{ account: { role: string } }>().account.role, 'guest');
    const state = await t.app.inject({ method: 'GET', url: '/api/live/state', headers: { cookie: guest } });
    assert.equal(state.statusCode, 200);
    assert.equal(state.json<{ state: { running: boolean }; listeners: number }>().state.running, false);
    assert.equal(state.json<{ listeners: number }>().listeners, 0);
    for (const url of ['/api/team/languages', '/api/team/qr', '/api/team/glossary', '/api/team/glossary/live-instruction?language=en', '/api/auth/passkeys']) {
      assert.equal((await t.app.inject({ method: 'GET', url, headers: { cookie: guest } })).statusCode, 200, url);
    }
    const glossary = await t.app.inject({ method: 'GET', url: '/api/team/glossary', headers: { cookie: guest } });
    assert.match(glossary.body, /Grace/);
    // Their own sign-in stays theirs: a passkey can be added.
    assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/passkeys/options', headers: { cookie: guest } })).statusCode, 200);
    await t.app.close();
  });

  it('ROLE-GUEST-03 a guest gets no operator channel (it carries the listeners), an owner does', async () => {
    const { t, guest, owner, slug } = await setup();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = t.app.server.address() as AddressInfo;
    const url = `ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=operator`;
    const refused = new WebSocket(url, { headers: { cookie: guest } });
    const [, reason] = (await once(refused, 'close')) as [number, Buffer];
    assert.equal(reason.toString('utf8'), 'not authorised');
    const ok = new WebSocket(url, { headers: { cookie: owner } });
    await once(ok, 'open');
    ok.close();
    await t.app.close();
  });

  it('ROLE-GUEST-04 an owner gives a guest a role; existing members keep theirs', async () => {
    const { t, owner, guest, guestId } = await setup();
    const members = await t.app.inject({ method: 'GET', url: '/api/team/members', headers: { cookie: owner } });
    const roles = members.json<{ members: { email: string; role: string }[] }>().members.map((m) => [m.email, m.role]);
    assert.deepEqual(roles, [
      ['owner@maranata.no', 'owner'],
      ['guest@example.org', 'guest'],
    ]);
    const promoted = await t.app.inject({ method: 'PATCH', url: `/api/team/members/${guestId}`, headers: { cookie: owner }, payload: { role: 'operator' } });
    assert.equal(promoted.statusCode, 200);
    assert.equal(promoted.json<{ member: { role: string } }>().member.role, 'operator');
    // The same session may now act.
    assert.equal((await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie: guest } })).statusCode !== 403, true);
    assert.equal(t.ctx.accounts.getById(guestId)?.newcomer, false, 'giving a role clears the newcomer notice');
    await t.app.close();
  });

  it('ROLE-GUEST-05 the role migration keeps every member, session and passkey (no cascade)', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 18));
    const now = new Date().toISOString();
    db.prepare("INSERT INTO church (id, slug, name, created_at, updated_at) VALUES ('ch_1', 'maranata', 'Maranata', ?, ?)").run(now, now);
    db.prepare("INSERT INTO account (id, church_id, email, email_lower, display_name, role, created_at, updated_at, account_sub) VALUES ('acc_1', 'ch_1', 'a@x.no', 'a@x.no', 'A', 'owner', ?, ?, 'sub-a')").run(now, now);
    db.prepare("INSERT INTO session (id, account_id, token_hash, created_at, expires_at, last_seen_at) VALUES ('ses_1', 'acc_1', 'h', ?, ?, ?)").run(now, now, now);
    db.prepare("INSERT INTO passkey (id, account_id, credential_id, public_key, counter, name, created_at) VALUES ('pk_1', 'acc_1', 'c', x'01', 0, 'P', ?)").run(now);
    const result = migrate(db, MIGRATIONS.filter((m) => m.version <= 19));
    assert.deepEqual(result.applied, ['19:role_guest']);
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    assert.deepEqual(db.prepare('SELECT id, role, account_sub FROM account').all(), [{ id: 'acc_1', role: 'owner', account_sub: 'sub-a' }]);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM session').get() as { n: number }).n, 1);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM passkey').get() as { n: number }).n, 1);
    db.prepare("INSERT INTO account (id, church_id, email, email_lower, display_name, role, created_at, updated_at) VALUES ('acc_2', 'ch_1', 'g@x.no', 'g@x.no', 'G', 'guest', ?, ?)").run(now, now);
    assert.throws(() => db.prepare("INSERT INTO account (id, church_id, email, email_lower, display_name, role, created_at, updated_at) VALUES ('acc_3', 'ch_1', 'z@x.no', 'z@x.no', 'Z', 'admin', ?, ?)").run(now, now));
    db.close();
  });
});
