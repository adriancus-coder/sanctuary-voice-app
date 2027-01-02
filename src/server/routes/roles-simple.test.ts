/**
 * ROLES-SIMPLE: the team role follows the one role set at the church account
 * (guest → guest, member → operator, admin → owner), at every account sign-in
 * and every background refresh, while ROLES_FROM_ACCOUNT is on. Against a real
 * OpenID Connect provider configured like cont.sanctuaryvoice.com.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, type TestApp } from '../test-support.ts';
import { freePort, startTestProvider, TestBrowser, type TestProvider } from '../auth/test-account-provider.ts';
import { AccountRefresher } from '../auth/account-refresh.ts';
import { ROLE_FROM_ACCOUNT } from '../auth/account-roles.ts';
import { rolesFromClaims } from '../auth/account-sso.ts';
import { loadConfig } from '../config.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';

const CLIENT_ID = 'voice';
const SECRET = 'test-client-secret';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const HOUR = 60 * 60 * 1000;

interface Rig {
  readonly sv: string;
  readonly t: TestApp;
  readonly provider: TestProvider;
  readonly slug: string;
  readonly churchId: string;
  readonly warnings: string[];
}

const closers: (() => Promise<void>)[] = [];
after(async () => {
  for (const c of closers) await c();
});

function mockLive() {
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}

async function rig(env: Record<string, string> = { ROLES_FROM_ACCOUNT: 'true' }): Promise<Rig> {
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
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]);
  const warnings: string[] = [];
  const log = t.ctx.log as { warn: (msg: string) => void };
  log.warn = (msg: string) => {
    warnings.push(msg);
  };
  return { sv, t, provider, slug: church.slug, churchId: church.id, warnings };
}

async function signIn(r: Rig, browser: TestBrowser, sub: string): Promise<URL> {
  r.provider.signInAs(sub);
  const { url } = await browser.go(`${r.sv}/auth/login`);
  return new URL(url);
}

async function me(r: Rig, browser: TestBrowser): Promise<number> {
  return (await browser.request(`${r.sv}/api/auth/me`)).status;
}

function person(r: Rig, sub: string, email: string, role: string | undefined): void {
  r.provider.people.set(sub, {
    sub,
    name: email.split('@')[0] ?? email,
    email,
    emailVerified: true,
    churches: [r.slug],
    ...(role !== undefined ? { roles: { [r.slug]: role } } : {}),
  });
}

function setRole(r: Rig, sub: string, role: string): void {
  const p = r.provider.people.get(sub);
  assert.ok(p);
  p.roles = { [r.slug]: role };
}

const roleOf = (r: Rig, email: string): string | undefined => r.t.ctx.accounts.getByEmail(email)?.role;

async function ownerCookie(r: Rig): Promise<string> {
  const res = await r.t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: OWNER.email, password: OWNER.password } });
  assert.equal(res.statusCode, 200);
  return `sv_session=${res.cookies[0]?.value ?? ''}`;
}

describe('ROLES-SIMPLE', () => {
  it('ROLES-SIMPLE-01 the three roles map to guest, operator and owner; unknown roles are ignored', () => {
    assert.deepEqual(ROLE_FROM_ACCOUNT, { guest: 'guest', member: 'operator', admin: 'owner' });
    assert.deepEqual(rolesFromClaims({ app_roles: { a: 'admin', b: 'member', c: 'guest', d: 'owner', e: 3 } }), { a: 'admin', b: 'member', c: 'guest' });
    assert.equal(rolesFromClaims({ apps: { voice: ['a'] } }), null);
    const base = { NODE_ENV: 'test', COOKIE_SECRET: 'test-cookie-secret-0123456789' };
    const account = { ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com', ACCOUNT_CLIENT_ID: 'voice', ACCOUNT_CLIENT_SECRET: 'x' };
    assert.equal(loadConfig(base).rolesFromAccount, false);
    assert.equal(loadConfig({ ...base, ROLES_FROM_ACCOUNT: 'true' }).rolesFromAccount, false, 'no effect without the account sign-in');
    assert.equal(loadConfig({ ...base, ...account }).rolesFromAccount, false, 'off by default');
    assert.equal(loadConfig({ ...base, ...account, ROLES_FROM_ACCOUNT: 'true' }).rolesFromAccount, true);
  });

  it('ROLES-SIMPLE-02 setting off: everything as today (no `roles` asked, roles never changed, Members editable)', async () => {
    const r = await rig({});
    person(r, 'sub-ana', 'ana@example.org', 'admin');
    r.provider.signInAs('sub-ana');
    const start = await new TestBrowser().request(`${r.sv}/auth/login`);
    assert.equal(new URL(start.headers.get('location') ?? '').searchParams.get('scope'), 'openid profile email access');
    await signIn(r, new TestBrowser(), 'sub-ana');
    assert.equal(roleOf(r, 'ana@example.org'), 'guest', 'a newcomer stays a guest, whatever the account says');
    const cookie = await ownerCookie(r);
    const list = await r.t.app.inject({ method: 'GET', url: '/api/team/members', headers: { cookie } });
    const body = list.json<{ members: { email: string; roleFromAccount: boolean }[]; accountUrl: string | null }>();
    assert.equal(body.accountUrl, null);
    assert.ok(body.members.every((m) => !m.roleFromAccount));
    const ana = r.t.ctx.accounts.getByEmail('ana@example.org');
    assert.ok(ana);
    const patched = await r.t.app.inject({ method: 'PATCH', url: `/api/team/members/${ana.id}`, headers: { cookie }, payload: { role: 'operator' } });
    assert.equal(patched.statusCode, 200);
  });

  it('ROLES-SIMPLE-03 at sign-in: the app asks for `roles`; guest → Guest, member → Operator, admin → Owner', async () => {
    const r = await rig();
    r.provider.signInAs('sub-x');
    const start = await new TestBrowser().request(`${r.sv}/auth/login`);
    assert.equal(new URL(start.headers.get('location') ?? '').searchParams.get('scope'), 'openid profile email access roles');
    for (const [sub, email, role, expected] of [
      ['sub-g', 'g@example.org', 'guest', 'guest'],
      ['sub-m', 'm@example.org', 'member', 'operator'],
      ['sub-a', 'a@example.org', 'admin', 'owner'],
    ] as const) {
      person(r, sub, email, role);
      const browser = new TestBrowser();
      assert.equal((await signIn(r, browser, sub)).pathname, '/team');
      assert.equal(await me(r, browser), 200);
      assert.equal(roleOf(r, email), expected, `${role} → ${expected}`);
    }
    // An existing member linked at their first account sign-in takes the account's role too.
    r.t.ctx.accounts.create({ churchId: r.churchId, email: 'old@example.org', displayName: 'Old', role: 'operator' });
    person(r, 'sub-old', 'old@example.org', 'guest');
    await signIn(r, new TestBrowser(), 'sub-old');
    assert.equal(roleOf(r, 'old@example.org'), 'guest');
    // No role for this church in the token: the role here stays.
    person(r, 'sub-n', 'n@example.org', undefined);
    await signIn(r, new TestBrowser(), 'sub-n');
    assert.equal(roleOf(r, 'n@example.org'), 'guest');
  });

  it('ROLES-SIMPLE-04 at a background refresh the role follows, without signing out', async () => {
    const r = await rig();
    person(r, 'sub-m', 'm@example.org', 'member');
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-m');
    assert.equal(roleOf(r, 'm@example.org'), 'operator');
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    const refresher = new AccountRefresher(r.t.ctx, sso);
    const t0 = Date.now();
    setRole(r, 'sub-m', 'admin');
    assert.deepEqual(await refresher.round(new Date(t0 + HOUR)), { refreshed: 1, ended: 0, unreachable: 0 });
    assert.equal(roleOf(r, 'm@example.org'), 'owner');
    assert.equal(await me(r, browser), 200, 'still signed in');
    // Owner rights now (same session): the newcomers list is for owners only.
    assert.equal((await browser.request(`${r.sv}/api/team/newcomers`)).status, 200);
    setRole(r, 'sub-m', 'guest');
    assert.deepEqual(await refresher.round(new Date(t0 + 2 * HOUR)), { refreshed: 1, ended: 0, unreachable: 0 });
    assert.equal(roleOf(r, 'm@example.org'), 'guest');
    assert.equal(await me(r, browser), 200, 'still signed in');
    const refused = await browser.request(`${r.sv}/api/live/start`, { method: 'POST', body: '{}', contentType: 'application/json' });
    assert.equal(refused.status, 403, 'a guest cannot start the service');
  });

  it('ROLES-SIMPLE-05 never no admin: the last owner keeps the role, a warning is logged and the owners are told', async () => {
    const r = await rig();
    // The first-run owner links their church account, which says Member.
    person(r, 'sub-owner', OWNER.email, 'member');
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-owner');
    assert.equal(roleOf(r, OWNER.email), 'owner', 'kept: the church would have no owner');
    assert.ok(r.warnings.some((w) => w.includes('without an owner')));
    const told = await browser.request(`${r.sv}/api/team/newcomers`);
    const body = (await told.json()) as { roleKept: { displayName: string; wanted: string }[]; accountUrl: string };
    assert.deepEqual(body.roleKept.map((k) => k.wanted), ['operator']);
    assert.equal(body.accountUrl, r.provider.issuer);
    const members = (await (await browser.request(`${r.sv}/api/team/members`)).json()) as { members: { email: string; roleKept: string | null }[] };
    assert.equal(members.members.find((m) => m.email === OWNER.email)?.roleKept, 'operator');

    // Someone else becomes Admin at the account service; at the next refresh the old owner becomes Operator.
    person(r, 'sub-new', 'new@example.org', 'admin');
    await signIn(r, new TestBrowser(), 'sub-new');
    assert.equal(roleOf(r, 'new@example.org'), 'owner');
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    await new AccountRefresher(r.t.ctx, sso).round(new Date(Date.now() + HOUR));
    assert.equal(roleOf(r, OWNER.email), 'operator');
    assert.equal(r.t.ctx.accounts.getByEmail(OWNER.email)?.roleKeptWanted, null, 'the notice goes away');
    assert.equal(r.t.ctx.accounts.countOwners(r.churchId), 1);
  });

  it('ROLES-SIMPLE-06 a live service is never stopped: a lower role waits until it has stopped; a higher one applies at once', async () => {
    const r = await rig();
    person(r, 'sub-m', 'm@example.org', 'admin');
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-m');
    assert.equal(roleOf(r, 'm@example.org'), 'owner');
    const started = await browser.request(`${r.sv}/api/live/start`, { method: 'POST', body: '{}', contentType: 'application/json' });
    assert.equal(started.status, 200);
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    const refresher = new AccountRefresher(r.t.ctx, sso);
    const t0 = Date.now();
    setRole(r, 'sub-m', 'guest');
    await refresher.round(new Date(t0 + HOUR));
    assert.equal(roleOf(r, 'm@example.org'), 'owner', 'waits while the service runs');
    assert.ok(r.t.ctx.live.isRunning(r.churchId));
    assert.equal(await me(r, browser), 200);
    // A guest who becomes Member during the service may help at once.
    person(r, 'sub-g', 'g@example.org', 'guest');
    const helper = new TestBrowser();
    await signIn(r, helper, 'sub-g');
    setRole(r, 'sub-g', 'member');
    await new AccountRefresher(r.t.ctx, sso).round(new Date(t0 + HOUR));
    assert.equal(roleOf(r, 'g@example.org'), 'operator');
    // The person who started it stops it; the next refresh applies the lower role.
    const stopped = await browser.request(`${r.sv}/api/live/stop`, { method: 'POST', body: '{}', contentType: 'application/json' });
    assert.equal(stopped.status, 200);
    await refresher.round(new Date(t0 + 2 * HOUR));
    assert.equal(roleOf(r, 'm@example.org'), 'guest');
  });

  it('ROLES-SIMPLE-07 Members: a church-account member\'s role is shown, not edited; local members and other changes as today', async () => {
    const r = await rig();
    person(r, 'sub-m', 'm@example.org', 'member');
    await signIn(r, new TestBrowser(), 'sub-m');
    const local = r.t.ctx.accounts.create({ churchId: r.churchId, email: 'local@example.org', displayName: 'Local', role: 'operator' });
    const cookie = await ownerCookie(r);
    const list = await r.t.app.inject({ method: 'GET', url: '/api/team/members', headers: { cookie } });
    const body = list.json<{ members: { id: string; email: string; roleFromAccount: boolean }[]; accountUrl: string }>();
    assert.equal(body.accountUrl, r.provider.issuer);
    const byEmail = (e: string) => body.members.find((m) => m.email === e);
    assert.equal(byEmail('m@example.org')?.roleFromAccount, true);
    assert.equal(byEmail('local@example.org')?.roleFromAccount, false);
    assert.equal(byEmail(OWNER.email)?.roleFromAccount, false, 'not linked yet: signs in the old way');
    const m = r.t.ctx.accounts.getByEmail('m@example.org');
    assert.ok(m);
    const refused = await r.t.app.inject({ method: 'PATCH', url: `/api/team/members/${m.id}`, headers: { cookie }, payload: { role: 'owner' } });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json<{ error: { code: string } }>().error.code, 'role_from_account');
    assert.equal(roleOf(r, 'm@example.org'), 'operator');
    // Stopping access is still done here.
    const stop = await r.t.app.inject({ method: 'PATCH', url: `/api/team/members/${m.id}`, headers: { cookie }, payload: { disabled: true } });
    assert.equal(stop.statusCode, 200);
    // A member who signs in the old way keeps their local role, which the owner still sets here.
    const local2 = await r.t.app.inject({ method: 'PATCH', url: `/api/team/members/${local.id}`, headers: { cookie }, payload: { role: 'guest' } });
    assert.equal(local2.statusCode, 200);
    assert.equal(roleOf(r, 'local@example.org'), 'guest');
  });

  it('ROLES-SIMPLE-08 the old way in (LOCAL_SIGNIN) never applies the account role', async () => {
    const r = await rig();
    // The account says Guest for the owner, but the owner signs in with the password: nothing is asked of the account.
    person(r, 'sub-owner', OWNER.email, 'guest');
    await ownerCookie(r);
    assert.equal(roleOf(r, OWNER.email), 'owner');
    assert.equal(r.t.ctx.accounts.getByEmail(OWNER.email)?.accountSub, null);
  });

  it('TEAM-ROLES-01 church_roles: Owner → owner, the translation tick → operator, anyone else looks; it wins over app_roles', () => {
    const roles = (church_roles: unknown, app_roles?: unknown) => rolesFromClaims({ church_roles, ...(app_roles !== undefined ? { app_roles } : {}) });
    assert.deepEqual(
      roles({
        a: { role: 'owner', duties: [] },
        b: { role: 'operator', duties: ['songs', 'translation'] },
        c: { role: 'leader', duties: ['translation'] },
        d: { role: 'operator', duties: ['songs', 'live', 'projector'] },
        e: { role: 'member', duties: ['translation'] },
        f: { role: 'root', duties: ['translation'] },
        g: 'owner',
        h: { role: 'leader' },
      }),
      { a: 'admin', b: 'member', c: 'member', d: 'guest', e: 'guest', h: 'guest' },
    );
    assert.deepEqual(roles({ a: { role: 'operator', duties: ['live'] } }, { a: 'member', z: 'member' }), { a: 'guest', z: 'member' }, 'a church with no role set yet keeps the older one');
    assert.deepEqual(roles({}, { a: 'member' }), { a: 'member' });
    assert.equal(rolesFromClaims({}), null);
  });

  it('TEAM-ROLES-02 at sign-in and refresh the translation tick gives and takes the translation', async () => {
    const r = await rig();
    person(r, 'sub-t', 't@example.org', 'member');
    const p = r.provider.people.get('sub-t');
    assert.ok(p);
    p.churchRoles = {};
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-t');
    assert.equal(roleOf(r, 't@example.org'), 'operator', 'no role set yet: as until now');
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    const refresher = new AccountRefresher(r.t.ctx, sso);
    const t0 = Date.now();
    p.churchRoles = { [r.slug]: { role: 'operator', duties: ['songs', 'live'] } };
    await refresher.round(new Date(t0 + HOUR));
    assert.equal(roleOf(r, 't@example.org'), 'guest', 'no tick: looks');
    p.churchRoles = { [r.slug]: { role: 'leader', duties: ['songs', 'translation'] } };
    await refresher.round(new Date(t0 + 2 * HOUR));
    assert.equal(roleOf(r, 't@example.org'), 'operator');
    p.churchRoles = { [r.slug]: { role: 'owner', duties: [] } };
    await refresher.round(new Date(t0 + 3 * HOUR));
    assert.equal(roleOf(r, 't@example.org'), 'owner');
    assert.equal(await me(r, browser), 200, 'still signed in');
  });
});
