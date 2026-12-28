/**
 * LIVE-STATUS: GET /api/live/status (the operator's status card) and
 * POST /api/live/events (the operator's own LiveKit reconnects): who may read
 * it (Owner and Operator, not Guest), what it says while a service runs, and
 * the events the live path writes (start, a language, stop).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { freshApp, type LiveOverrides, type TestApp } from '../test-support.ts';
import { hashPassword } from '../auth/password.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import type { StreamDiagnostics } from '../live/service.ts';
import type { LiveEvent } from '../live/event-log.ts';

const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const PASSWORD = 'member-password-12';

interface StatusBody {
  nowMs: number;
  running: boolean;
  streams: StreamDiagnostics[];
  events: LiveEvent[];
  songs: { online: boolean; current: unknown; songOriginal: boolean; quotaSpentUntil: string | null };
  demo: unknown;
  silence: { mode: string; open: boolean | null };
}

function mockLive(): LiveOverrides {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, lingerMs: 0 };
}

async function signIn(app: FastifyInstance, email: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password } });
  assert.equal(res.statusCode, 200);
  return `sv_session=${res.cookies[0]?.value ?? ''}`;
}

/** A church with an owner, an operator and a guest, each signed in. */
async function setup(): Promise<{ t: TestApp; churchId: string; owner: string; operator: string; guest: string }> {
  const t = await freshApp({}, mockLive());
  const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
  const owner = `sv_session=${first.cookies[0]?.value ?? ''}`;
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }, { code: 'de' }]);
  const hash = await hashPassword(PASSWORD);
  t.ctx.accounts.create({ churchId: church.id, email: 'op@maranata.no', displayName: 'Ola', role: 'operator', passwordHash: hash });
  const guest = t.ctx.accounts.createFromAccount({ churchId: church.id, email: 'guest@maranata.no', displayName: 'Gina', sub: 'sub-gina' });
  t.ctx.accounts.setPassword(guest.id, hash);
  return { t, churchId: church.id, owner, operator: await signIn(t.app, 'op@maranata.no', PASSWORD), guest: await signIn(t.app, 'guest@maranata.no', PASSWORD) };
}

const get = (app: FastifyInstance, cookie: string) => app.inject({ method: 'GET', url: '/api/live/status', headers: { cookie } });

describe('LIVE-STATUS routes', () => {
  it('Owner and Operator see the status; Guest gets 403 guest; nobody signed in gets 401', async () => {
    const { t, owner, operator, guest } = await setup();
    assert.equal((await get(t.app, owner)).statusCode, 200);
    assert.equal((await get(t.app, operator)).statusCode, 200);
    const refused = await get(t.app, guest);
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.json<{ error: { code: string } }>().error.code, 'guest');
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/live/status' })).statusCode, 401);
    const post = await t.app.inject({ method: 'POST', url: '/api/live/events', headers: { cookie: guest }, payload: { kind: 'op_reconnecting' } });
    assert.equal(post.statusCode, 403);
    await t.app.close();
  });

  it('shows each language being heard, and the timeline of what happened, newest first', async () => {
    const { t, churchId, owner } = await setup();
    await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie: owner } });
    await t.ctx.live.addConsumer(churchId, 'en', 'dev-1', 'listener');
    const res = await get(t.app, owner);
    const body = res.json<StatusBody>();
    assert.equal(body.running, true);
    assert.deepEqual(
      body.streams.map((s) => [s.key, s.state, s.consumers]),
      [['en', 'running', 1]],
    );
    assert.deepEqual(
      body.events.map((e) => [e.kind, e.lang]),
      [
        ['engine_open', 'en'],
        ['lang_start', 'en'],
        ['service_start', null],
      ],
    );
    assert.deepEqual(body.songs, { online: false, current: null, songOriginal: false, quotaSpentUntil: null });
    assert.equal(body.demo, null);

    await t.app.inject({ method: 'POST', url: '/api/live/stop', headers: { cookie: owner } });
    const after = (await get(t.app, owner)).json<StatusBody>();
    assert.equal(after.running, false);
    assert.deepEqual(after.streams, []);
    const [last] = after.events;
    assert.deepEqual([last?.kind, last?.code], ['service_stop', 'team']);
    await t.app.close();
  });

  it('takes the operator page own reconnects into the timeline, and refuses anything else', async () => {
    const { t, operator } = await setup();
    const ok = await t.app.inject({ method: 'POST', url: '/api/live/events', headers: { cookie: operator }, payload: { kind: 'op_reconnected', ms: 1800 } });
    assert.equal(ok.statusCode, 200);
    const first = (await get(t.app, operator)).json<StatusBody>().events[0];
    assert.deepEqual({ kind: first?.kind, ms: first?.ms }, { kind: 'op_reconnected', ms: 1800 });
    // Only the page's own kinds: it cannot write a server event.
    const bad = await t.app.inject({ method: 'POST', url: '/api/live/events', headers: { cookie: operator }, payload: { kind: 'service_start' } });
    assert.equal(bad.statusCode, 400);
    await t.app.close();
  });

  it('a demo church sees its minutes today', async () => {
    const { t, churchId, owner } = await setup();
    t.ctx.db.prepare('INSERT INTO church_demo (church_id, demo_until, live_minutes_per_day) VALUES (?, ?, ?)').run(churchId, '2099-12-31', 30);
    const body = (await get(t.app, owner)).json<StatusBody>();
    assert.deepEqual(body.demo && { limitMinutes: (body.demo as { limitMinutes: number }).limitMinutes, usedMinutes: (body.demo as { usedMinutes: number }).usedMinutes }, { limitMinutes: 30, usedMinutes: 0 });
    await t.app.close();
  });
});

describe('SILENCE-GENTLE setting', () => {
  it('light by default; the owner changes it, the operator sees it, and a running service follows', async () => {
    const { t, churchId, owner, operator, guest } = await setup();
    const patch = (cookie: string, silenceMode: string) => t.app.inject({ method: 'PATCH', url: '/api/team/settings', headers: { cookie }, payload: { silenceMode } });
    const silence = async (cookie: string) => (await get(t.app, cookie)).json<StatusBody>().silence;
    assert.equal((await silence(operator)).mode, 'light');
    await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie: owner } });
    assert.deepEqual(await silence(operator), { mode: 'light', open: true });

    assert.equal((await patch(operator, 'off')).statusCode, 403);
    assert.equal((await patch(guest, 'off')).statusCode, 403);
    assert.equal((await patch(owner, 'sometimes')).statusCode, 400);
    assert.equal((await silence(owner)).mode, 'light');
    for (const mode of ['off', 'normal']) {
      const res = await patch(owner, mode);
      assert.equal(res.json<{ settings: { silenceMode: string } }>().settings.silenceMode, mode);
      assert.equal(t.ctx.churchSettings.get(churchId).silenceMode, mode);
      assert.equal((await silence(operator)).mode, mode);
    }
    await t.app.close();
  });
});
