/**
 * GEMINI-SAVE: Google's credit ran out. Over HTTP: the state every page gets says
 * so, and only the team's Restart (POST /api/live/restart-engine) asks Google again.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from '../test-support.ts';
import { hashPassword } from '../auth/password.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import type { ServiceSnapshot } from '../live/service.ts';

const SPENT = 'Live connection closed before setup completed (code 1011): Your prepayment credits are depleted.';

describe('GEMINI-SAVE restart after a top-up', () => {
  it('Owner and Operator may restart; a guest may not; nothing is asked of Google in between', async () => {
    const engine = new MockEngine({ clock: new FakeClock(), outputSampleRate: 24000 });
    const transport = new MockTransport();
    const t = await freshApp({}, { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, lingerMs: 0 });
    const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: { churchName: 'Maranata', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' } });
    const owner = `sv_session=${first.cookies[0]?.value ?? ''}`;
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    const passwordHash = await hashPassword('member-password-12');
    t.ctx.accounts.create({ churchId: church.id, email: 'op@maranata.no', displayName: 'Ola', role: 'operator', passwordHash });
    const guest = t.ctx.accounts.createFromAccount({ churchId: church.id, email: 'guest@maranata.no', displayName: 'Gina', sub: 'sub-gina' });
    t.ctx.accounts.setPassword(guest.id, passwordHash);
    const signIn = async (email: string): Promise<string> => {
      const res = await t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password: 'member-password-12' } });
      return `sv_session=${res.cookies[0]?.value ?? ''}`;
    };
    const restart = (cookie: string) => t.app.inject({ method: 'POST', url: '/api/live/restart-engine', headers: { cookie } });

    assert.equal((await restart(owner)).statusCode, 400, 'nothing to restart while the service is stopped');
    await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie: owner } });
    engine.failOpens = SPENT;
    await t.ctx.live.addConsumer(church.id, 'en', 'a', 'listener');
    const state = (await t.app.inject({ method: 'GET', url: '/api/live/state', headers: { cookie: owner } })).json<{ state: ServiceSnapshot }>().state;
    assert.equal(state.halted, true);
    assert.equal(engine.opens.length, 1);

    assert.equal((await restart(await signIn('guest@maranata.no'))).statusCode, 403);
    assert.equal(engine.opens.length, 1);
    const refused = await restart(await signIn('op@maranata.no'));
    assert.equal(refused.json<{ ok: boolean }>().ok, false, 'Google still refuses');
    engine.failOpens = null;
    const back = (await restart(owner)).json<{ ok: boolean; state: ServiceSnapshot }>();
    assert.equal(back.ok, true);
    assert.equal(back.state.halted, false);
    assert.equal(back.state.languages[0]?.active, true);
    await t.app.close();
  });
});
