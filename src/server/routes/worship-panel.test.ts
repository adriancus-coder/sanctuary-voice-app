/**
 * WORSHIP-TRANSLATE-PANEL: who may run the live translation from the worship
 * app's operator screen, the one-time code, the session it opens and the
 * framing permission of the panel page.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import { PanelGrants, PANEL_CODE_TTL_MS } from '../bridge/panel-grants.ts';
import { cleanOrigin } from './worship-panel.ts';

const WORSHIP = 'https://worship.sanctuaryvoice.com';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };

function cookieOf(res: LightMyRequestResponse): string {
  return (res.cookies as { name: string; value: string }[]).map((c) => `${c.name}=${c.value}`).join('; ');
}

async function stand(): Promise<{ t: TestApp; churchId: string; slug: string; pairingToken: string }> {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  const t = await freshApp({}, { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } });
  const first = await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER });
  assert.equal(first.statusCode, 201);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }, { code: 'no' }]);
  const { token } = t.ctx.bridgeStore.createPairing(church.id, 'Maranata Worship');
  return { t, churchId: church.id, slug: church.slug, pairingToken: token };
}

function member(t: TestApp, churchId: string, sub: string, role: 'owner' | 'operator' | 'guest'): string {
  const made = t.ctx.accounts.create({ churchId, email: `${sub}@example.org`, displayName: sub, role });
  t.ctx.accounts.linkAccountSub(made.id, sub);
  return made.id;
}

const ask = (app: FastifyInstance, token: string | null, body: object) =>
  app.inject({ method: 'POST', url: '/api/bridge/operator-panel', headers: token !== null ? { authorization: `Bearer ${token}` } : {}, payload: body });

interface Allowed {
  ok: true;
  allowed: boolean;
  reason?: string;
  role?: string;
  url?: string;
}

function codeIn(url: string): string {
  const code = new URL(url).searchParams.get('c');
  assert.ok(code);
  return code;
}

describe('WORSHIP-TRANSLATE-PANEL', () => {
  it('WORSHIP-PANEL-01 an operator and an owner of the paired church get the panel; a guest, a stranger and a disabled member do not', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    member(t, churchId, 'sub-op', 'operator');
    member(t, churchId, 'sub-owner', 'owner');
    member(t, churchId, 'sub-guest', 'guest');
    const disabled = member(t, churchId, 'sub-off', 'operator');
    t.ctx.accounts.setDisabled(disabled, true);

    for (const [sub, role] of [
      ['sub-op', 'operator'],
      ['sub-owner', 'owner'],
    ] as const) {
      const res = await ask(t.app, pairingToken, { sub, churchKey: slug, origin: WORSHIP });
      assert.equal(res.statusCode, 200);
      const body = res.json<Allowed>();
      assert.equal(body.allowed, true, sub);
      assert.equal(body.role, role);
      assert.match(body.url ?? '', /^https:\/\/next\.sanctuaryvoice\.com\/team\/worship-panel\?c=[A-Za-z0-9_-]{20,}$/);
    }
    for (const [sub, reason] of [
      ['sub-guest', 'role'],
      ['sub-off', 'role'],
      ['sub-nobody', 'not_member'],
    ] as const) {
      const body = (await ask(t.app, pairingToken, { sub, churchKey: slug, origin: WORSHIP })).json<Allowed>();
      assert.equal(body.allowed, false, sub);
      assert.equal(body.reason, reason);
      assert.equal(body.url, undefined);
    }
    await t.app.close();
  });

  it('WORSHIP-PANEL-02 another church: a different church key, or the same person in another church, gets nothing', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    member(t, churchId, 'sub-op', 'operator');
    const other = t.ctx.churches.create({ name: 'Betania Oslo' });
    member(t, other.id, 'sub-elsewhere', 'owner');

    const wrongKey = (await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: 'betania-oslo', origin: WORSHIP })).json<Allowed>();
    assert.deepEqual([wrongKey.allowed, wrongKey.reason], [false, 'other_church']);
    const elsewhere = (await ask(t.app, pairingToken, { sub: 'sub-elsewhere', churchKey: slug, origin: WORSHIP })).json<Allowed>();
    assert.deepEqual([elsewhere.allowed, elsewhere.reason], [false, 'not_member']);
    await t.app.close();
  });

  it('WORSHIP-PANEL-03 without a pairing, or with a bad origin, the call is refused', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    member(t, churchId, 'sub-op', 'operator');
    assert.equal((await ask(t.app, null, { sub: 'sub-op', churchKey: slug, origin: WORSHIP })).statusCode, 401);
    assert.equal((await ask(t.app, 'not-a-token', { sub: 'sub-op', churchKey: slug, origin: WORSHIP })).statusCode, 401);
    assert.equal((await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: slug, origin: 'javascript:alert(1)' })).statusCode, 400);
    // Unpaired from Sanctuary Voice: the worship app must pair again.
    t.ctx.bridgeStore.releasePairing(churchId, t.ctx.bridgeStore.pairings(churchId)[0]?.id ?? '');
    assert.equal((await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: slug, origin: WORSHIP })).statusCode, 401);
    await t.app.close();
  });

  it('WORSHIP-PANEL-04 the code opens a session once; with it the panel starts and stops the service', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    member(t, churchId, 'sub-op', 'operator');
    const url = (await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: slug, origin: WORSHIP })).json<Allowed>().url ?? '';
    const code = codeIn(url);

    const opened = await t.app.inject({ method: 'POST', url: '/api/team/worship-panel/session', payload: { code } });
    assert.equal(opened.statusCode, 200);
    const body = opened.json<{ account: { role: string; church: { slug: string } }; parentOrigin: string }>();
    assert.equal(body.account.role, 'operator');
    assert.equal(body.account.church.slug, slug);
    assert.equal(body.parentOrigin, WORSHIP);
    const cookie = cookieOf(opened);
    assert.match(cookie, /sv_session=/);

    // Once only.
    const again = await t.app.inject({ method: 'POST', url: '/api/team/worship-panel/session', payload: { code } });
    assert.equal(again.statusCode, 401);
    assert.equal(again.json<{ error: { code: string } }>().error.code, 'panel_code');

    const start = await t.app.inject({ method: 'POST', url: '/api/live/start', headers: { cookie } });
    assert.equal(start.statusCode, 200);
    assert.equal(start.json<{ state: { running: boolean } }>().state.running, true);
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/live/operator-token', headers: { cookie } })).statusCode, 200);
    const stop = await t.app.inject({ method: 'POST', url: '/api/live/stop', headers: { cookie } });
    assert.equal(stop.json<{ state: { running: boolean } }>().state.running, false);
    await t.app.close();
  });

  it('WORSHIP-PANEL-05 a role lowered between the code and the panel opening is refused', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    const id = member(t, churchId, 'sub-op', 'operator');
    const code = codeIn((await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: slug, origin: WORSHIP })).json<Allowed>().url ?? '');
    t.ctx.accounts.setRole(id, 'guest');
    const opened = await t.app.inject({ method: 'POST', url: '/api/team/worship-panel/session', payload: { code } });
    assert.equal(opened.statusCode, 403);
    assert.equal(opened.json<{ error: { code: string } }>().error.code, 'panel_role');
    assert.equal(cookieOf(opened), '');
    await t.app.close();
  });

  it('WORSHIP-PANEL-06 the panel page may be framed by the worship app its code names, and nothing else may', async () => {
    const { t, churchId, slug, pairingToken } = await stand();
    member(t, churchId, 'sub-op', 'operator');
    const code = codeIn((await ask(t.app, pairingToken, { sub: 'sub-op', churchKey: slug, origin: `${WORSHIP}/events/4/operator` })).json<Allowed>().url ?? '');
    const framed = await t.app.inject({ method: 'GET', url: `/team/worship-panel?c=${code}` });
    assert.equal(framed.headers['content-security-policy'], `frame-ancestors 'self' ${WORSHIP}`);
    const noCode = await t.app.inject({ method: 'GET', url: '/team/worship-panel' });
    assert.equal(noCode.headers['content-security-policy'], "frame-ancestors 'self'");
    const otherPage = await t.app.inject({ method: 'GET', url: `/team/settings?c=${code}` });
    assert.equal(otherPage.headers['content-security-policy'], "frame-ancestors 'self'");
    await t.app.close();
  });

  it('WORSHIP-PANEL-07 a code ends after two minutes; origins are kept to scheme, host and port', () => {
    let now = 1_000_000;
    const grants = new PanelGrants(() => now);
    const { code } = grants.issue({ accountId: 'a', churchId: 'c', origin: WORSHIP });
    assert.equal(grants.originOf(code), WORSHIP);
    now += PANEL_CODE_TTL_MS;
    assert.equal(grants.originOf(code), null);
    assert.equal(grants.consume(code), null);
    assert.equal(cleanOrigin('https://worship.sanctuaryvoice.com/events/3?x=1'), WORSHIP);
    assert.equal(cleanOrigin('http://localhost:3000/'), 'http://localhost:3000');
    assert.equal(cleanOrigin('data:text/html,hi'), null);
  });
});
