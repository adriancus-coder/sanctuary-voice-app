/** GEMINI-SAVE: engine-minutes per church, day (Norway) and language; the cost estimate; the monthly warning; who may see and change them. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from '../test-support.ts';
import { hashPassword } from '../auth/password.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from './transport.ts';
import type { EngineUsageView } from './engine-usage.ts';

const MINUTE = 60_000;

async function setup(start: string) {
  let now = Date.parse(start);
  const t = await freshApp({}, { demoNow: () => now });
  const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: { churchName: 'Maranata', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' } });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return {
    t,
    churchId: church.id,
    owner: `sv_session=${first.cookies[0]?.value ?? ''}`,
    usage: t.ctx.engineUsage,
    to: (at: string) => {
      now = Date.parse(at);
    },
  };
}

describe('GEMINI-SAVE engine-minutes', () => {
  it('adds up every language, and gives the minutes around midnight in Norway to their own days', async () => {
    // 23:59 in Oslo on 30 December (UTC+1).
    const { t, churchId, usage, to } = await setup('2026-12-30T22:59:00Z');
    usage.add(churchId, 'en', MINUTE);
    usage.add(churchId, 'ru', MINUTE);
    to('2026-12-30T23:00:00Z'); // midnight in Oslo, still the 30th in UTC
    usage.add(churchId, 'en', 2 * MINUTE);
    const view = usage.view(churchId);
    assert.equal(view.today.minutes, 2);
    assert.equal(view.month.minutes, 4);
    assert.deepEqual(view.languages, [
      { language: 'en', today: 2, month: 3 },
      { language: 'ru', today: 0, month: 1 },
    ]);
    const rows = t.ctx.db.prepare('SELECT day, language, ms FROM engine_usage ORDER BY day, language').all();
    assert.deepEqual(rows, [
      { day: '2026-12-30', language: 'en', ms: MINUTE },
      { day: '2026-12-30', language: 'ru', ms: MINUTE },
      { day: '2026-12-31', language: 'en', ms: 2 * MINUTE },
    ]);
    // A new month starts from zero.
    to('2026-12-31T23:00:00Z');
    usage.add(churchId, 'en', 5 * MINUTE);
    assert.equal(usage.view(churchId).month.minutes, 5);
    // Another church has its own count.
    assert.equal(usage.view('ch_other').month.minutes, 0);
    await t.app.close();
  });

  it('estimates the cost only with a price, and warns above 80 % of the monthly minutes', async () => {
    const { t, churchId, owner, usage } = await setup('2026-12-15T10:00:00Z');
    usage.add(churchId, 'en', 80 * MINUTE);
    assert.equal(usage.view(churchId).today.cost, null);
    assert.equal(usage.view(churchId).warning, null);
    const patch = (payload: Record<string, unknown>, cookie = owner) => t.app.inject({ method: 'PATCH', url: '/api/team/settings', headers: { cookie }, payload });
    assert.equal((await patch({ engineMinutePrice: 0.037, engineMinutesWarning: 100 })).statusCode, 200);
    const at80 = usage.view(churchId);
    assert.equal(at80.today.cost, 2.96);
    assert.deepEqual(at80.warning, { minutes: 100, percent: 80, reached: false }, 'at 80 % not yet');
    usage.add(churchId, 'en', MINUTE);
    assert.deepEqual(usage.view(churchId).warning, { minutes: 100, percent: 81, reached: true });
    assert.equal((await patch({ engineMinutePrice: -1 })).statusCode, 400);
    // Emptied again: no estimate, no warning; other settings untouched.
    await patch({ engineMinutePrice: null, engineMinutesWarning: null });
    assert.equal(usage.view(churchId).month.cost, null);
    assert.equal(usage.view(churchId).warning, null);

    // The Operator sees the figures but does not change them; a guest sees none.
    const passwordHash = await hashPassword('member-password-12');
    t.ctx.accounts.create({ churchId, email: 'op@maranata.no', displayName: 'Ola', role: 'operator', passwordHash });
    const guest = t.ctx.accounts.createFromAccount({ churchId, email: 'guest@maranata.no', displayName: 'Gina', sub: 'sub-gina' });
    t.ctx.accounts.setPassword(guest.id, passwordHash);
    const signIn = async (email: string): Promise<string> => `sv_session=${(await t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password: 'member-password-12' } })).cookies[0]?.value ?? ''}`;
    const operator = await signIn('op@maranata.no');
    const read = (cookie: string, url: string) => t.app.inject({ method: 'GET', url, headers: { cookie } });
    assert.equal((await read(operator, '/api/live/usage')).json<EngineUsageView>().month.minutes, 81);
    assert.equal((await read(operator, '/api/live/status')).json<{ usage: EngineUsageView }>().usage.today.minutes, 81);
    assert.equal((await patch({ engineMinutePrice: 1 }, operator)).statusCode, 403);
    assert.equal((await read(await signIn('guest@maranata.no'), '/api/live/usage')).statusCode, 403);
    await t.app.close();
  });

  it('counts what a running service sends', async () => {
    const engine = new MockEngine({ clock: new FakeClock(), outputSampleRate: 24000 });
    const transport = new MockTransport();
    const t = await freshApp({}, { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, lingerMs: 0 });
    await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: { churchName: 'Maranata', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' } });
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    await t.ctx.live.start(church.id);
    await t.ctx.live.addConsumer(church.id, 'en', 'a', 'listener');
    await t.ctx.live.addConsumer(church.id, 'ru', 'b', 'listener');
    const second = new Int16Array(16_000).fill(8000);
    for (let i = 0; i < 90; i++) transport.pushMic(second);
    await t.ctx.live.stop(church.id);
    const view = t.ctx.engineUsage.view(church.id);
    assert.equal(view.month.minutes, 3, 'two languages, a minute and a half each');
    await t.app.close();
  });
});
