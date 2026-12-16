/**
 * ACCOUNT-SIGNIN: the team signs in with the church account, against a real
 * OpenID Connect provider configured like cont.sanctuaryvoice.com (see
 * auth/test-account-provider.ts). Both servers listen on 127.0.0.1 and a small
 * browser walks the same redirects a real one would.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { freshApp, type TestApp } from '../test-support.ts';
import { freePort, startTestProvider, TestBrowser, type TestProvider } from '../auth/test-account-provider.ts';
import { AccountRefresher } from '../auth/account-refresh.ts';
import { exportAccounts } from '../cli/export-accounts.ts';
import { loadConfig, ConfigError } from '../config.ts';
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
  close(): Promise<void>;
}

const rigs: Rig[] = [];
after(async () => {
  for (const r of rigs) await r.close();
});

function mockLive() {
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}

/** Sanctuary Voice with the account sign-in on, a provider, and the church with its owner (made on the first-run screen). */
async function rig(env: Record<string, string> = {}, options: { providerDown?: boolean } = {}): Promise<Rig> {
  const svPort = await freePort();
  const sv = `http://127.0.0.1:${String(svPort)}`;
  const provider = await startTestProvider({
    clientId: CLIENT_ID,
    clientSecret: SECRET,
    redirectUri: `${sv}/auth/callback`,
    postLogoutRedirectUri: `${sv}/team`,
    backchannelLogoutUri: `${sv}/auth/backchannel-logout`,
  });
  if (options.providerDown === true) await provider.stop();
  const t = await freshApp({ PUBLIC_BASE_URL: sv, ACCOUNT_ISSUER: provider.issuer, ACCOUNT_CLIENT_ID: CLIENT_ID, ACCOUNT_CLIENT_SECRET: SECRET, ...env }, mockLive());
  await t.app.listen({ port: svPort, host: '127.0.0.1' });
  const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
  assert.equal(first.statusCode, 201);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]);
  const r: Rig = {
    sv,
    t,
    provider,
    slug: church.slug,
    close: async () => {
      await t.app.close();
      await provider.close();
    },
  };
  rigs.push(r);
  return r;
}

/** Walks /auth/login → provider → /auth/callback as `sub`; returns where it ended. */
async function signIn(r: Rig, browser: TestBrowser, sub: string, next?: string): Promise<URL> {
  r.provider.signInAs(sub);
  const { url } = await browser.go(`${r.sv}/auth/login${next !== undefined ? `?next=${encodeURIComponent(next)}` : ''}`);
  return new URL(url);
}

async function me(r: Rig, browser: TestBrowser): Promise<number> {
  return (await browser.request(`${r.sv}/api/auth/me`)).status;
}

describe('ACCOUNT-SIGNIN settings', () => {
  it('ACCOUNT-SIGNIN-01 unset: everything as today (no account route, local sign-in offered and working)', async () => {
    const t = await freshApp({ LOCAL_SIGNIN: 'false' });
    assert.equal(t.ctx.config.account, null);
    assert.equal(t.ctx.config.localSignIn, true, 'LOCAL_SIGNIN is ignored without the account sign-in');
    await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
    const state = await t.app.inject({ method: 'GET', url: '/api/auth/state' });
    assert.deepEqual(state.json<{ signIn: unknown }>().signIn, { account: false, local: true });
    assert.equal((await t.app.inject({ method: 'GET', url: '/auth/login' })).statusCode, 404);
    assert.equal((await t.app.inject({ method: 'POST', url: '/auth/backchannel-logout', payload: 'logout_token=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).statusCode, 404);
    const signedIn = await t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: OWNER.email, password: OWNER.password } });
    assert.equal(signedIn.statusCode, 200);
    const out = await t.app.inject({ method: 'POST', url: '/api/auth/sign-out', headers: { cookie: `sv_session=${signedIn.cookies[0]?.value ?? ''}` } });
    assert.deepEqual(out.json(), { ok: true });
    await t.app.close();
  });

  it('ACCOUNT-SIGNIN-02 the three settings come together; LOCAL_SIGNIN turns today\'s sign-in off only with them', () => {
    const base = { NODE_ENV: 'test', COOKIE_SECRET: 'test-cookie-secret-0123456789' };
    assert.throws(() => loadConfig({ ...base, ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com' }), ConfigError);
    const on = loadConfig({ ...base, ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com/', ACCOUNT_CLIENT_ID: 'voice', ACCOUNT_CLIENT_SECRET: 'x', LOCAL_SIGNIN: 'false' });
    assert.deepEqual(on.account, { issuer: 'https://cont.sanctuaryvoice.com', clientId: 'voice', clientSecret: 'x' });
    assert.equal(on.localSignIn, false);
    assert.equal(loadConfig({ ...base, ACCOUNT_ISSUER: 'https://c.example', ACCOUNT_CLIENT_ID: 'voice', ACCOUNT_CLIENT_SECRET: 'x' }).localSignIn, true);
  });
});

describe('ACCOUNT-SIGNIN sign-in', () => {
  it('ACCOUNT-SIGNIN-03 first sign-in matches the team member by email, links the account and keeps the role', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian C.', email: 'Owner@Maranata.no', emailVerified: true, churches: [r.slug] });
    const state = await r.t.app.inject({ method: 'GET', url: '/api/auth/state' });
    assert.deepEqual(state.json<{ signIn: unknown }>().signIn, { account: true, local: true });

    const browser = new TestBrowser();
    const landed = await signIn(r, browser, 'sub-owner', '/team/settings');
    assert.equal(landed.pathname, '/team/settings');
    assert.equal(await me(r, browser), 200);
    const owner = r.t.ctx.accounts.getByEmail(OWNER.email);
    assert.equal(owner?.accountSub, 'sub-owner');
    assert.equal(owner.role, 'owner');
    assert.equal(owner.displayName, 'Adrian C.', 'the name follows the account service');

    // Later the email changes at the account service: the link (sub) still finds the member; the email follows.
    const person = r.provider.people.get('sub-owner');
    assert.ok(person);
    person.email = 'adrian@maranata.no';
    const second = new TestBrowser();
    assert.equal((await signIn(r, second, 'sub-owner')).pathname, '/team');
    assert.equal(r.t.ctx.accounts.getById(owner.id)?.email, 'adrian@maranata.no');

    // An open redirect is not possible through `next`.
    const third = new TestBrowser();
    assert.equal((await signIn(r, third, 'sub-owner', '//evil.example/x')).href, `${r.sv}/team`);
  });

  it('ACCOUNT-SIGNIN-04 without a verified email nobody is found, linked or made', async () => {
    const r = await rig();
    r.provider.people.set('sub-y', { sub: 'sub-y', name: 'Someone', email: OWNER.email, emailVerified: false, churches: [r.slug] });
    const browser = new TestBrowser();
    const landed = await signIn(r, browser, 'sub-y');
    assert.equal(landed.pathname, '/team/');
    assert.equal(landed.searchParams.get('account'), 'no_email');
    assert.equal(browser.cookie(r.sv, 'sv_session'), undefined);
    assert.equal(await me(r, browser), 401);
    assert.equal(r.t.ctx.accounts.getByEmail(OWNER.email)?.accountSub, null);
    r.provider.people.set('sub-z', { sub: 'sub-z', name: 'New', email: 'new@example.org', emailVerified: false, churches: [r.slug] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-z')).searchParams.get('account'), 'no_email');
    assert.equal(r.t.ctx.accounts.getByEmail('new@example.org'), undefined);
  });

  it('ACCOUNT-SIGNIN-05 a token that does not list this church, or not the app at all, gets the no-access page', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: ['another-church'] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-owner')).searchParams.get('account'), 'no_church');
    const person = r.provider.people.get('sub-owner');
    assert.ok(person);
    person.churches = null;
    assert.equal((await signIn(r, new TestBrowser(), 'sub-owner')).searchParams.get('account'), 'no_app');
    // A disabled team member here is refused too.
    person.churches = [r.slug];
    const owner = r.t.ctx.accounts.getByEmail(OWNER.email);
    assert.ok(owner);
    r.t.ctx.accounts.setDisabled(owner.id, true);
    assert.equal((await signIn(r, new TestBrowser(), 'sub-owner')).searchParams.get('account'), 'disabled');
    // "Sign in with another account" ends the account session (no ID token to hint with: the client id instead).
    const sw = await r.t.app.inject({ method: 'GET', url: '/auth/switch' });
    assert.equal(sw.statusCode, 302);
    const to = new URL(String(sw.headers.location));
    assert.equal(`${to.origin}${to.pathname}`, `${r.provider.issuer}/session/end`);
    assert.equal(to.searchParams.get('client_id'), CLIENT_ID);
  });

  it('ACCOUNT-SIGNIN-06 the account service down: say so, and today\'s sign-in still works while LOCAL_SIGNIN is on', async () => {
    const r = await rig({}, { providerDown: true });
    const browser = new TestBrowser();
    const { url } = await browser.go(`${r.sv}/auth/login`);
    assert.equal(new URL(url).searchParams.get('account'), 'unreachable');
    const local = await r.t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: OWNER.email, password: OWNER.password } });
    assert.equal(local.statusCode, 200, 'the owner is never locked out while the fallback is on');

    // Back up: the account sign-in works without a restart of the app.
    await r.provider.restart();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    assert.equal((await signIn(r, browser, 'sub-owner')).pathname, '/team');

    // Down again after the app already knew it: still a clear notice on the team page, not the browser's error page.
    await r.provider.stop();
    const later = await new TestBrowser().go(`${r.sv}/auth/login`);
    assert.equal(new URL(later.url).searchParams.get('account'), 'unreachable');
  });

  it('ACCOUNT-SIGNIN-07 LOCAL_SIGNIN=false: only the church account; passkey, password and reset refuse', async () => {
    const r = await rig({ LOCAL_SIGNIN: 'false' });
    const state = await r.t.app.inject({ method: 'GET', url: '/api/auth/state' });
    assert.deepEqual(state.json<{ signIn: unknown }>().signIn, { account: true, local: false });
    for (const [url, payload] of [
      ['/api/auth/sign-in', { email: OWNER.email, password: OWNER.password }],
      ['/api/auth/passkeys/auth/options', {}],
      ['/api/auth/password-reset/request', { email: OWNER.email }],
    ] as const) {
      const res = await r.t.app.inject({ method: 'POST', url, payload });
      assert.equal(res.statusCode, 403, url);
      assert.equal(res.json<{ error: { code: string } }>().error.code, 'local_signin_off');
    }
  });
});

describe('ACCOUNT-SIGNIN sessions', () => {
  it('ACCOUNT-SIGNIN-08 a background refresh during a running service keeps the session, the service and the microphone', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-owner');
    const started = await browser.request(`${r.sv}/api/live/start`, { method: 'POST', body: '{}', contentType: 'application/json' });
    assert.equal(started.status, 200);
    const church = r.t.ctx.churches.getBySlug(r.slug);
    assert.ok(church);
    const running = (): boolean => r.t.ctx.live.isRunning(church.id);
    assert.ok(running());
    // The operator's live connection (the one the microphone page holds), opened with the session cookie.
    const cookie = `sv_session=${browser.cookie(r.sv, 'sv_session') ?? ''}`;
    const operator = new WebSocket(`${r.sv.replace('http', 'ws')}/api/live/ws?church=${r.slug}&role=operator`, { headers: { cookie } });
    await once(operator, 'open');
    const live = (): boolean => running() && operator.readyState === WebSocket.OPEN;

    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    const refresher = new AccountRefresher(r.t.ctx, sso);
    const t0 = Date.now();
    assert.deepEqual(await refresher.round(new Date(t0 + 10 * 60 * 1000)), { refreshed: 0, ended: 0, unreachable: 0 }, 'not due yet');
    assert.deepEqual(await refresher.round(new Date(t0 + HOUR)), { refreshed: 1, ended: 0, unreachable: 0 });
    assert.equal(await me(r, browser), 200);
    assert.ok(live());

    // The account service is down: nothing ends; it is tried again later.
    await r.provider.stop();
    assert.deepEqual(await refresher.round(new Date(t0 + 2 * HOUR)), { refreshed: 0, ended: 0, unreachable: 1 });
    assert.equal(await me(r, browser), 200);
    assert.ok(live());
    await r.provider.restart();
    assert.deepEqual(await refresher.round(new Date(t0 + 3 * HOUR)), { refreshed: 1, ended: 0, unreachable: 0 }, 'the rotated refresh token was kept');
    assert.ok(live());
    operator.close();

    // The church was taken away at the account service: the next refresh ends the session.
    const person = r.provider.people.get('sub-owner');
    assert.ok(person);
    person.churches = [];
    assert.deepEqual(await refresher.round(new Date(t0 + 4 * HOUR)), { refreshed: 0, ended: 1, unreachable: 0 });
    assert.equal(await me(r, browser), 401);
  });

  it('ACCOUNT-SIGNIN-09 a person disabled at the account service: the refresh is refused and the session ends', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-owner');
    const person = r.provider.people.get('sub-owner');
    assert.ok(person);
    person.disabled = true;
    const sso = r.t.ctx.accountSignIn;
    assert.ok(sso);
    assert.deepEqual(await new AccountRefresher(r.t.ctx, sso).round(new Date(Date.now() + HOUR)), { refreshed: 0, ended: 1, unreachable: 0 });
    assert.equal(await me(r, browser), 401);
  });

  it('ACCOUNT-SIGNIN-10 the app\'s sign-out also ends the account session (RP-initiated logout)', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-owner');
    const out = await browser.request(`${r.sv}/api/auth/sign-out`, { method: 'POST', body: '{}', contentType: 'application/json' });
    const { endSessionUrl } = (await out.json()) as { endSessionUrl?: string };
    assert.ok(endSessionUrl);
    const end = new URL(endSessionUrl);
    assert.equal(`${end.origin}${end.pathname}`, `${r.provider.issuer}/session/end`);
    assert.ok(end.searchParams.get('id_token_hint'));
    assert.equal(end.searchParams.get('post_logout_redirect_uri'), `${r.sv}/team`);
    assert.equal(await me(r, browser), 401);

    // The provider asks, the browser confirms, and it comes back to the team app.
    const page = await browser.go(endSessionUrl);
    const back = await browser.submitForm(page.url, await page.res.text(), { logout: 'yes' });
    assert.equal(back.url, `${r.sv}/team`);
    // The account session is gone: the next sign-in asks again (here: nobody to sign in fails at the provider).
    r.provider.signInAs('nobody');
    const again = await browser.go(`${r.sv}/auth/login`);
    assert.notEqual(new URL(again.url).origin, r.sv, 'the provider wants a sign-in again');
  });

  it('ACCOUNT-SIGNIN-11 signing out elsewhere ends only that session here (back-channel logout); a bad token is refused', async () => {
    const r = await rig();
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    const phone = new TestBrowser();
    const laptop = new TestBrowser();
    await signIn(r, phone, 'sub-owner');
    await signIn(r, laptop, 'sub-owner');

    // On the phone, the person signs out at the account service (as from another app: no ID token here).
    const page = await phone.go(`${r.provider.issuer}/session/end?client_id=${CLIENT_ID}`);
    await phone.submitForm(page.url, await page.res.text(), { logout: 'yes' });
    for (let i = 0; i < 50 && (await me(r, phone)) === 200; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await me(r, phone), 401);
    assert.equal(await me(r, laptop), 200, 'the other device keeps its own session');

    const bad = await fetch(`${r.sv}/auth/backchannel-logout`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'logout_token=not.a.token' });
    assert.equal(bad.status, 400);
    assert.equal(await me(r, laptop), 200);
  });
});

describe('ACCOUNT-AUTOCREATE', () => {
  it('ACCOUNT-AUTOCREATE-01 a new person given the app in this church is made with the lowest role, linked, logged and new for the owners', async () => {
    const r = await rig();
    r.provider.people.set('sub-ana', { sub: 'sub-ana', name: 'Ana Pop', email: 'Ana@Example.org', emailVerified: true, churches: ['not-here', r.slug] });
    const browser = new TestBrowser();
    assert.equal((await signIn(r, browser, 'sub-ana')).pathname, '/team');
    assert.equal(await me(r, browser), 200);
    const ana = r.t.ctx.accounts.getByEmail('ana@example.org');
    assert.ok(ana);
    assert.equal(ana.role, 'operator', 'the lowest team role, never owner');
    assert.equal(ana.accountSub, 'sub-ana');
    assert.equal(ana.displayName, 'Ana Pop');
    assert.equal(ana.hasPassword, false);
    assert.equal(ana.churchId, r.t.ctx.churches.getBySlug(r.slug)?.id);
    assert.equal(ana.newcomer, true);
    // Her own team page works, but owner pages refuse her.
    const owners = await browser.request(`${r.sv}/api/team/newcomers`);
    assert.equal(owners.status, 403);

    // The next time she is found by `sub`: nobody new is made, the role stays.
    assert.equal((await signIn(r, new TestBrowser(), 'sub-ana')).pathname, '/team');
    assert.equal(r.t.ctx.accounts.listByChurch(ana.churchId).length, 2);

    // The owners' notice: listed, set the role (no longer new), or "seen".
    const jar = { cookie: '' };
    const signedIn = await r.t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: OWNER.email, password: OWNER.password } });
    jar.cookie = `sv_session=${signedIn.cookies[0]?.value ?? ''}`;
    const listed = await r.t.app.inject({ method: 'GET', url: '/api/team/newcomers', headers: { cookie: jar.cookie } });
    assert.deepEqual(
      listed.json<{ newcomers: { id: string; displayName: string; role: string }[] }>().newcomers.map((n) => [n.id, n.displayName, n.role]),
      [[ana.id, 'Ana Pop', 'operator']],
    );
    const members = await r.t.app.inject({ method: 'GET', url: '/api/team/members', headers: { cookie: jar.cookie } });
    const row = members.json<{ members: { id: string; newcomer: boolean; joinedViaAccount: boolean }[] }>().members.find((m) => m.id === ana.id);
    assert.equal(row?.newcomer, true);
    assert.equal(row.joinedViaAccount, true);
    const promoted = await r.t.app.inject({ method: 'PATCH', url: `/api/team/members/${ana.id}`, payload: { role: 'owner' }, headers: { cookie: jar.cookie } });
    assert.equal(promoted.statusCode, 200);
    const after = await r.t.app.inject({ method: 'GET', url: '/api/team/newcomers', headers: { cookie: jar.cookie } });
    assert.deepEqual(after.json<{ newcomers: unknown[] }>().newcomers, []);

    // A second newcomer, dismissed with "seen".
    r.provider.people.set('sub-dan', { sub: 'sub-dan', name: 'Dan', email: 'dan@example.org', emailVerified: true, churches: [r.slug] });
    await signIn(r, new TestBrowser(), 'sub-dan');
    const seen = await r.t.app.inject({ method: 'POST', url: '/api/team/newcomers/seen', payload: {}, headers: { cookie: jar.cookie } });
    assert.deepEqual(seen.json(), { seen: 1 });
    assert.equal(r.t.ctx.accounts.getByEmail('dan@example.org')?.role, 'operator');
  });

  it('ACCOUNT-AUTOCREATE-02 existing members keep their role whether found by email or by sub', async () => {
    const r = await rig();
    const church = r.t.ctx.churches.getBySlug(r.slug);
    assert.ok(church);
    const ion = r.t.ctx.accounts.create({ churchId: church.id, email: 'ion@maranata.no', displayName: 'Ion', role: 'operator' });
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    r.provider.people.set('sub-ion', { sub: 'sub-ion', name: 'Ion', email: 'ion@maranata.no', emailVerified: true, churches: [r.slug] });
    for (let round = 0; round < 2; round++) {
      await signIn(r, new TestBrowser(), 'sub-owner');
      await signIn(r, new TestBrowser(), 'sub-ion');
    }
    const owner = r.t.ctx.accounts.getByEmail(OWNER.email);
    assert.equal(owner?.role, 'owner');
    assert.equal(owner.newcomer, false);
    assert.equal(r.t.ctx.accounts.getById(ion.id)?.role, 'operator');
    assert.equal(r.t.ctx.accounts.getById(ion.id)?.newcomer, false);
    assert.equal(r.t.ctx.accounts.listByChurch(church.id).length, 2, 'nobody was made');
  });

  it('ACCOUNT-AUTOCREATE-03 refused: no church in the token, a church key this app does not know, an email already linked to someone else', async () => {
    const r = await rig();
    r.provider.people.set('sub-a', { sub: 'sub-a', name: 'A', email: 'a@example.org', emailVerified: true, churches: [] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-a')).searchParams.get('account'), 'no_church');
    r.provider.people.set('sub-b', { sub: 'sub-b', name: 'B', email: 'b@example.org', emailVerified: true, churches: ['betel-oslo'] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-b')).searchParams.get('account'), 'unknown_church');
    assert.equal(r.t.ctx.accounts.getByEmail('a@example.org'), undefined);
    assert.equal(r.t.ctx.accounts.getByEmail('b@example.org'), undefined);
    // The owner links first; another person at the account service with the same email is not let in.
    r.provider.people.set('sub-owner', { sub: 'sub-owner', name: 'Adrian', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    await signIn(r, new TestBrowser(), 'sub-owner');
    r.provider.people.set('sub-other', { sub: 'sub-other', name: 'Other', email: OWNER.email, emailVerified: true, churches: [r.slug] });
    assert.equal((await signIn(r, new TestBrowser(), 'sub-other')).searchParams.get('account'), 'unknown');
    assert.equal(r.t.ctx.accounts.getByEmail(OWNER.email)?.accountSub, 'sub-owner');
  });
});

describe('ACCOUNT-SIGNIN team host', () => {
  it('ACCOUNT-SIGNIN-13 with TEAM_ORIGIN the sign-in lives on the team host: /auth is served there and moves there from the main site', async () => {
    const t = await freshApp({
      TEAM_ORIGIN: 'https://app.sanctuaryvoice.com',
      ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com',
      ACCOUNT_CLIENT_ID: CLIENT_ID,
      ACCOUNT_CLIENT_SECRET: SECRET,
    });
    const sso = t.ctx.accountSignIn;
    assert.ok(sso);
    assert.equal(sso.redirectUri, 'https://app.sanctuaryvoice.com/auth/callback');
    assert.equal(sso.postLogoutRedirectUri, 'https://app.sanctuaryvoice.com');
    const moved = await t.app.inject({ method: 'GET', url: '/auth/login?next=/settings', headers: { host: 'next.sanctuaryvoice.com' } });
    assert.equal(moved.statusCode, 302);
    assert.equal(moved.headers.location, 'https://app.sanctuaryvoice.com/auth/login?next=%2Fsettings');
    // On the team host the callback is answered by the app (here: no sign-in pending), not sent to the main site.
    const callback = await t.app.inject({ method: 'GET', url: '/auth/callback?code=x&state=y', headers: { host: 'app.sanctuaryvoice.com' } });
    assert.equal(callback.statusCode, 302);
    assert.equal(callback.headers.location, 'https://app.sanctuaryvoice.com/?account=expired');
    await t.app.close();
  });
});

describe('ACCOUNT-SIGNIN export', () => {
  it('ACCOUNT-SIGNIN-12 writes every active team member in the account service\'s import format', async () => {
    const t = await freshApp();
    await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    t.ctx.accounts.create({ churchId: church.id, email: 'Ion@Maranata.no', displayName: 'Ion', role: 'operator' });
    const gone = t.ctx.accounts.create({ churchId: church.id, email: 'old@maranata.no', displayName: 'Old', role: 'operator' });
    t.ctx.accounts.setDisabled(gone.id, true);
    assert.deepEqual(exportAccounts(t.ctx.db, { app: 'voice' }), [
      { email: 'owner@maranata.no', name: 'Adrian', app: 'voice', church: 'maranata-stavanger', churchName: 'Maranata Stavanger', role: 'owner' },
      { email: 'ion@maranata.no', name: 'Ion', app: 'voice', church: 'maranata-stavanger', churchName: 'Maranata Stavanger', role: 'operator' },
    ]);
    assert.deepEqual(exportAccounts(t.ctx.db, { app: 'voice', church: 'elsewhere' }), []);
    await t.app.close();
  });
});
