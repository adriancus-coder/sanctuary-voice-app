/**
 * DEMO-CHURCH: churches the church account makes (demos, typically) are made
 * here at the first sign-in; the demo's end date and daily live minutes follow
 * the claim `church_info`; the daily limit stops the translation; an ended demo
 * cannot start and its listener page says so. Existing churches stay as they are.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';
import { freePort, startTestProvider, TestBrowser, type TestProvider } from '../auth/test-account-provider.ts';
import { AccountRefresher } from '../auth/account-refresh.ts';
import { churchInfoFromClaims } from '../auth/account-sso.ts';
import { demoEnded, osloDayOf } from '../../lib/demo.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import type { ServerMessage } from '../live/realtime.ts';

const CLIENT_ID = 'voice';
const SECRET = 'test-client-secret';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const closers: (() => Promise<void>)[] = [];
after(async () => {
  for (const c of closers) await c();
});

/** A clock the demo minutes read; moved by hand. */
function clock(start: number) {
  let now = start;
  return {
    now: () => now,
    move: (ms: number) => {
      now += ms;
    },
    set: (ms: number) => {
      now = ms;
    },
  };
}

function mockLive() {
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}

function day(offsetDays: number, from = Date.now()): string {
  return osloDayOf(from + offsetDays * DAY);
}

interface Rig {
  readonly sv: string;
  readonly t: TestApp;
  readonly provider: TestProvider;
  readonly slug: string;
}

async function rig(env: Record<string, string> = {}): Promise<Rig> {
  const svPort = await freePort();
  const sv = `http://127.0.0.1:${String(svPort)}`;
  const provider = await startTestProvider({
    clientId: CLIENT_ID,
    clientSecret: SECRET,
    redirectUri: `${sv}/auth/callback`,
    postLogoutRedirectUri: `${sv}/team`,
    backchannelLogoutUri: `${sv}/auth/backchannel-logout`,
  });
  const t = await freshApp({ PUBLIC_BASE_URL: sv, ACCOUNT_ISSUER: provider.issuer, ACCOUNT_CLIENT_ID: CLIENT_ID, ACCOUNT_CLIENT_SECRET: SECRET, ...env }, mockLive());
  await t.app.listen({ port: svPort, host: '127.0.0.1' });
  closers.push(async () => {
    await t.app.close();
    await provider.close();
  });
  assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER })).statusCode, 201);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return { sv, t, provider, slug: church.slug };
}

async function signIn(r: Rig, browser: TestBrowser, sub: string): Promise<URL> {
  r.provider.signInAs(sub);
  const { url } = await browser.go(`${r.sv}/auth/login`);
  return new URL(url);
}

function demoPerson(r: Rig, sub: string, key: string, info: { name: string; demo_until: string | null; live_minutes_per_day: number | null }, role?: string): void {
  r.provider.people.set(sub, {
    sub,
    name: 'Pastor Nord',
    email: `${sub}@example.org`,
    emailVerified: true,
    churches: [key],
    churchInfo: { [key]: info },
    ...(role !== undefined ? { roles: { [key]: role } } : {}),
  });
}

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
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

/** A church with its owner signed in locally, and a clock for the demo minutes. */
async function liveRig(startMs: number) {
  const c = clock(startMs);
  const t = await freshApp({}, { ...mockLive(), demoNow: c.now });
  closers.push(() => t.app.close());
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', { ...OWNER, churchName: 'Demo Nord' });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]);
  const sent: ServerMessage[] = [];
  const hub = t.ctx.hub as { toChurch: (id: string, m: ServerMessage) => void };
  const original = hub.toChurch.bind(t.ctx.hub);
  hub.toChurch = (id, m) => {
    sent.push(m);
    original(id, m);
  };
  return { t, jar, church, clock: c, sent };
}

describe('DEMO-CHURCH', () => {
  it('DEMO-CHURCH-01 reads `church_info`: names, dates and limits; anything malformed is left out', () => {
    assert.deepEqual(
      churchInfoFromClaims({
        church_info: {
          'demo-nord': { name: 'Demo Nord', demo_until: '2027-01-31', live_minutes_per_day: 90 },
          'maranata-stavanger': { name: 'Maranata Stavanger', demo_until: null, live_minutes_per_day: null },
          bad: { name: '', demo_until: '2027-01-31' },
          odd: { name: 'Odd', demo_until: 'soon', live_minutes_per_day: -5 },
        },
      }),
      {
        'demo-nord': { name: 'Demo Nord', demoUntil: '2027-01-31', liveMinutesPerDay: 90 },
        'maranata-stavanger': { name: 'Maranata Stavanger', demoUntil: null, liveMinutesPerDay: null },
        odd: { name: 'Odd', demoUntil: null, liveMinutesPerDay: null },
      },
    );
    assert.equal(churchInfoFromClaims({ apps: { voice: [] } }), null);
    // The end of the day in Norway, winter and summer time.
    assert.equal(demoEnded('2026-12-31', Date.parse('2026-12-31T22:59:59Z')), false);
    assert.equal(demoEnded('2026-12-31', Date.parse('2026-12-31T23:00:00Z')), true);
    assert.equal(demoEnded('2027-06-30', Date.parse('2027-06-30T21:59:59Z')), false);
    assert.equal(demoEnded('2027-06-30', Date.parse('2027-06-30T22:00:00Z')), true);
  });

  it('DEMO-CHURCH-02 an unknown church key described by `church_info` is made at the first sign-in (slug = key, name from the claim)', async () => {
    const r = await rig({ ROLES_FROM_ACCOUNT: 'true' });
    const until = day(20);
    demoPerson(r, 'sub-pastor', 'demo-nord', { name: 'Demo Nord', demo_until: until, live_minutes_per_day: 60 }, 'admin');
    const browser = new TestBrowser();
    const landed = await signIn(r, browser, 'sub-pastor');
    assert.equal(landed.searchParams.get('account'), null, `signed in, not refused (${landed.href})`);
    const church = r.t.ctx.churches.getBySlug('demo-nord');
    assert.ok(church);
    assert.equal(church.name, 'Demo Nord');
    assert.equal(church.demoUntil, until);
    assert.equal(church.liveMinutesPerDay, 60);
    const pastor = r.t.ctx.accounts.getByEmail('sub-pastor@example.org');
    assert.ok(pastor);
    assert.equal(pastor.churchId, church.id);
    assert.equal(pastor.role, 'owner', 'the role comes from app_roles as for everyone (admin → owner)');
    // The team pages see the demo for their banner.
    const me = await browser.request(`${r.sv}/api/auth/me`);
    const body = (await me.json()) as { account: { church: { demoUntil: string | null; liveMinutesPerDay: number | null } } };
    assert.deepEqual([body.account.church.demoUntil, body.account.church.liveMinutesPerDay], [until, 60]);
    // The church that was here before is untouched.
    const maranata = r.t.ctx.churches.getBySlug(r.slug);
    assert.deepEqual([maranata?.demoUntil, maranata?.liveMinutesPerDay], [null, null]);
    assert.equal(r.t.ctx.churches.list().length, 2);
  });

  it('DEMO-CHURCH-03 a reserved address refuses the sign-in clearly; without `church_info` the refusals stay as before', async () => {
    const r = await rig();
    demoPerson(r, 'sub-a', 'admin', { name: 'Admin Church', demo_until: day(5), live_minutes_per_day: null });
    const refused = await signIn(r, new TestBrowser(), 'sub-a');
    assert.equal(refused.searchParams.get('account'), 'church_refused');
    assert.equal(r.t.ctx.churches.getBySlug('admin'), undefined);
    assert.equal(r.t.ctx.accounts.getByEmail('sub-a@example.org'), undefined);
    // No claim: unknown church, as ACCOUNT-AUTOCREATE-03 has it.
    r.provider.people.set('sub-b', { sub: 'sub-b', name: 'B', email: 'b@example.org', emailVerified: true, churches: ['elsewhere'] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-b')).searchParams.get('account'), 'unknown_church');
    assert.equal(r.t.ctx.churches.getBySlug('elsewhere'), undefined);
  });

  it('DEMO-CHURCH-04 the end date and the daily minutes follow the claim at every sign-in and refresh', async () => {
    const r = await rig();
    demoPerson(r, 'sub-p', 'demo-sud', { name: 'Demo Sud', demo_until: day(3), live_minutes_per_day: 30 });
    await signIn(r, new TestBrowser(), 'sub-p');
    assert.equal(r.t.ctx.churches.getBySlug('demo-sud')?.liveMinutesPerDay, 30);
    // Extended and given more minutes at the account service: the background refresh brings it.
    const p = r.provider.people.get('sub-p');
    assert.ok(p);
    p.churchInfo = { 'demo-sud': { name: 'Demo Sud', demo_until: day(30), live_minutes_per_day: 120 } };
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    const round = await new AccountRefresher(r.t.ctx, sso).round(new Date(Date.now() + HOUR));
    assert.equal(round.refreshed, 1);
    assert.deepEqual([r.t.ctx.churches.getBySlug('demo-sud')?.demoUntil, r.t.ctx.churches.getBySlug('demo-sud')?.liveMinutesPerDay], [day(30), 120]);
    // Unticked: a normal church (no end, no limit), at the next sign-in.
    p.churchInfo = { 'demo-sud': { name: 'Demo Sud', demo_until: null, live_minutes_per_day: null } };
    await signIn(r, new TestBrowser(), 'sub-p');
    assert.deepEqual([r.t.ctx.churches.getBySlug('demo-sud')?.demoUntil, r.t.ctx.churches.getBySlug('demo-sud')?.liveMinutesPerDay], [null, null]);
    // A token without the claim (an older account service) changes nothing.
    r.t.ctx.churches.setDemo(r.t.ctx.churches.getBySlug('demo-sud')?.id ?? '', { demoUntil: day(9), liveMinutesPerDay: 10 });
    delete p.churchInfo;
    await signIn(r, new TestBrowser(), 'sub-p');
    assert.equal(r.t.ctx.churches.getBySlug('demo-sud')?.demoUntil, day(9));
  });

  it('DEMO-CHURCH-05 the daily limit: running time is counted per Norwegian day; at the limit the translation stops cleanly and cannot start again today', async () => {
    const start = Date.parse('2027-03-10T09:00:00Z');
    const { t, jar, church, clock: c, sent } = await liveRig(start);
    t.ctx.churches.setDemo(church.id, { demoUntil: '2027-03-31', liveMinutesPerDay: 2 });
    assert.equal((await inj(t.app, jar, 'POST', '/api/live/start')).statusCode, 200);
    c.move(70_000);
    await t.ctx.demoMinutes.tick();
    assert.equal(t.ctx.live.isRunning(church.id), true);
    let state = (await inj(t.app, jar, 'GET', '/api/live/state')).json<{ demo: { usedMinutes: number; limitMinutes: number; limitReached: boolean } }>();
    assert.deepEqual([state.demo.usedMinutes, state.demo.limitMinutes, state.demo.limitReached], [1, 2, false]);
    // Stopped by hand and started again: the minutes add up.
    await inj(t.app, jar, 'POST', '/api/live/stop');
    c.move(10 * 60_000);
    await inj(t.app, jar, 'POST', '/api/live/start');
    c.move(50_000);
    await t.ctx.demoMinutes.tick();
    assert.equal(t.ctx.live.isRunning(church.id), false, 'stopped at 2 minutes');
    assert.deepEqual(sent.at(-1), { t: 'demo-stop', reason: 'limit', minutes: 2 });
    state = (await inj(t.app, jar, 'GET', '/api/live/state')).json();
    assert.equal(state.demo.limitReached, true);
    const again = await inj(t.app, jar, 'POST', '/api/live/start');
    assert.equal(again.statusCode, 409);
    assert.equal(again.json<{ error: { code: string } }>().error.code, 'demo_limit');
    const pub = (await t.app.inject({ method: 'GET', url: `/api/churches/${church.slug}` })).json<{ liveLimitReached?: boolean; demoEnded?: boolean }>();
    assert.deepEqual([pub.liveLimitReached, pub.demoEnded], [true, undefined]);
    // The next Norwegian day starts from zero.
    c.move(DAY);
    assert.equal((await inj(t.app, jar, 'POST', '/api/live/start')).statusCode, 200);
    await inj(t.app, jar, 'POST', '/api/live/stop');
  });

  it('DEMO-CHURCH-06 a run across midnight in Norway is split between the two days', async () => {
    // 22:59:30 UTC = 23:59:30 in Oslo in winter.
    const { t, jar, church, clock: c } = await liveRig(Date.parse('2027-01-14T22:59:30Z'));
    t.ctx.churches.setDemo(church.id, { demoUntil: '2027-01-31', liveMinutesPerDay: 60 });
    await inj(t.app, jar, 'POST', '/api/live/start');
    c.move(90_000);
    await t.ctx.demoMinutes.tick();
    const rows = t.ctx.db.prepare('SELECT day, seconds FROM live_usage WHERE church_id = ? ORDER BY day').all(church.id);
    assert.deepEqual(rows, [
      { day: '2027-01-14', seconds: 30 },
      { day: '2027-01-15', seconds: 60 },
    ]);
    await inj(t.app, jar, 'POST', '/api/live/stop');
  });

  it('DEMO-CHURCH-07 after the last day: Start is refused, the listener page says the demo ended; a normal church behaves as before', async () => {
    const now = Date.parse('2027-02-01T12:00:00Z');
    const { t, jar, church, clock: c, sent } = await liveRig(now);
    t.ctx.churches.setDemo(church.id, { demoUntil: '2027-01-31', liveMinutesPerDay: null });
    const start = await inj(t.app, jar, 'POST', '/api/live/start');
    assert.equal(start.statusCode, 403);
    assert.equal(start.json<{ error: { code: string } }>().error.code, 'demo_ended');
    const pub = (await t.app.inject({ method: 'GET', url: `/api/churches/${church.slug}` })).json<{ demoEnded?: boolean }>();
    assert.equal(pub.demoEnded, true);
    const listen = await t.app.inject({ method: 'POST', url: `/api/churches/${church.slug}/listen`, payload: { language: 'en' } });
    assert.equal(listen.statusCode, 403);
    // A service still running when the demo ends (midnight) is stopped.
    t.ctx.churches.setDemo(church.id, { demoUntil: '2027-02-01', liveMinutesPerDay: null });
    assert.equal((await inj(t.app, jar, 'POST', '/api/live/start')).statusCode, 200);
    c.set(Date.parse('2027-02-01T23:00:30Z'));
    await t.ctx.demoMinutes.tick();
    assert.equal(t.ctx.live.isRunning(church.id), false);
    assert.deepEqual(sent.at(-1), { t: 'demo-stop', reason: 'ended', minutes: null });

    // Normal church: no demo fields anywhere, no limit, never stopped.
    t.ctx.churches.setDemo(church.id, { demoUntil: null, liveMinutesPerDay: 5 });
    assert.deepEqual([t.ctx.churches.getById(church.id)?.demoUntil, t.ctx.churches.getById(church.id)?.liveMinutesPerDay], [null, null]);
    assert.equal((await inj(t.app, jar, 'POST', '/api/live/start')).statusCode, 200);
    c.move(3 * HOUR);
    await t.ctx.demoMinutes.tick();
    assert.equal(t.ctx.live.isRunning(church.id), true);
    const state = (await inj(t.app, jar, 'GET', '/api/live/state')).json<{ demo: unknown }>();
    assert.equal(state.demo, null);
    const plain = (await t.app.inject({ method: 'GET', url: `/api/churches/${church.slug}` })).json<Record<string, unknown>>();
    assert.equal('demoEnded' in plain || 'liveLimitReached' in plain, false);
    await inj(t.app, jar, 'POST', '/api/live/stop');
  });
});
