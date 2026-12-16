/**
 * The team app on its own host (TEAM_ORIGIN): served at the root there, /team
 * moving there from the main site, church pages moving back, passkeys from
 * either origin, links and emails naming the team host, and nothing changed
 * for the worship app's bridge or for a service without TEAM_ORIGIN.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../app.ts';
import { createContext } from '../context.ts';
import { openDatabase } from '../db/db.ts';
import { createLogger } from '../logger.ts';
import { MemoryMailer } from '../mail/mailer.ts';
import { ConfigError } from '../config.ts';
import { freshApp, testConfig, type TestApp } from '../test-support.ts';
import { renderFrontPage } from '../../lib/front-page.ts';
import { TEAM_ROOT_META, teamManifest, teamShell, withoutTeamPrefix } from './team-host.ts';

const MAIN = 'next.sanctuaryvoice.com'; // PUBLIC_BASE_URL in the test config
const TEAM = 'app.sanctuaryvoice.com';
const TEAM_ORIGIN = `https://${TEAM}`;
const SHELL = '<!doctype html><html><head><link rel="manifest" href="/manifest.webmanifest" /><link rel="icon" href="/icons/icon.svg" type="image/svg+xml" /></head><body><div id="app"></div></body></html>';
const OWNER = { churchName: 'Betania', slug: 'betania', email: 'owner@betania.no', displayName: 'Noah', password: 'owner-password-1' };

async function teamApp(withOrigin: boolean): Promise<TestApp> {
  const t = await freshApp(withOrigin ? { TEAM_ORIGIN } : {});
  // freshApp builds without a shell; build again with one, on the same context.
  await t.app.close();
  const app = await buildApp(t.ctx, { shell: SHELL });
  await app.ready();
  return { ...t, app };
}

const get = (app: FastifyInstance, host: string, url: string, cookie = ''): Promise<LightMyRequestResponse> =>
  app.inject({ method: 'GET', url, headers: { host, ...(cookie !== '' ? { cookie } : {}) } });
const post = (app: FastifyInstance, host: string, url: string, payload: object, cookie = ''): Promise<LightMyRequestResponse> =>
  app.inject({ method: 'POST', url, payload, headers: { host, ...(cookie !== '' ? { cookie } : {}) } });

function sessionCookie(res: LightMyRequestResponse): string {
  const c = (res.cookies as { name: string; value: string }[]).find((x) => x.name === 'sv_session');
  assert.ok(c, 'a session cookie');
  return `sv_session=${c.value}`;
}

describe('TEAM_ORIGIN in the configuration', () => {
  it('is the origin only, and the team links follow it; unset, the team stays at /team', () => {
    const set = testConfig({ TEAM_ORIGIN: `${TEAM_ORIGIN}/some/path/` });
    assert.equal(set.teamOrigin, TEAM_ORIGIN);
    assert.equal(set.teamUrl, TEAM_ORIGIN);
    const unset = testConfig();
    assert.equal(unset.teamOrigin, null);
    assert.equal(unset.teamUrl, `https://${MAIN}/team`);
  });

  it('refuses the main site itself as the team host', () => {
    assert.throws(() => testConfig({ TEAM_ORIGIN: `https://${MAIN}` }), ConfigError);
  });
});

describe('team host: pages at the root', () => {
  it('serves every team page at the root of the team host, marked for the client', async () => {
    const t = await teamApp(true);
    for (const path of ['/', '/members', '/glossary', '/settings', '/settings/', '/qr', '/invite?token=abc', '/reset?token=abc']) {
      const res = await get(t.app, TEAM, path);
      assert.equal(res.statusCode, 200, path);
      assert.match(res.headers['content-type'] ?? '', /text\/html/, path);
      assert.ok(res.body.includes(TEAM_ROOT_META), path);
    }
    // The shell the service worker keeps there is the team's too.
    assert.ok((await get(t.app, TEAM, '/index.html')).body.includes(TEAM_ROOT_META));
    await t.app.close();
  });

  it('answers with the team manifest: its own name, icon and start at the root', async () => {
    const t = await teamApp(true);
    const res = await get(t.app, TEAM, '/manifest.webmanifest');
    assert.equal(res.statusCode, 200);
    const m = res.json<{ name: string; start_url: string; scope: string; id: string; icons: { src: string }[] }>();
    assert.deepEqual([m.start_url, m.scope, m.id], ['/', '/', '/']);
    assert.equal(m.name, 'Sanctuary Voice Team');
    assert.ok(m.icons.every((i) => i.src.startsWith('/icons/team-')));
    assert.deepEqual(m, teamManifest());
    await t.app.close();
  });

  it('serves the API, health and the realtime paths on the team host', async () => {
    const t = await teamApp(true);
    assert.equal((await get(t.app, TEAM, '/health')).statusCode, 200);
    const state = await get(t.app, TEAM, '/api/auth/state');
    assert.equal(state.statusCode, 200);
    assert.equal(state.json<{ needsFirstRun: boolean }>().needsFirstRun, true);
    // The live channel is an /api address: not moved, not served as a page.
    const ws = await get(t.app, TEAM, '/api/live/ws');
    assert.notEqual(ws.statusCode, 301);
    await t.app.close();
  });

  it('drops a leftover /team prefix on the team host, keeping the query', async () => {
    const t = await teamApp(true);
    const res = await get(t.app, TEAM, '/team/invite?token=abc%2Bdef&x=1');
    assert.equal(res.statusCode, 301);
    assert.equal(res.headers.location, '/invite?token=abc%2Bdef&x=1');
    assert.equal((await get(t.app, TEAM, '/team')).headers.location, '/');
    await t.app.close();
  });

  it('sends a church page opened on the team host back to the main site', async () => {
    const t = await teamApp(true);
    for (const path of ['/betania', '/betania?lang=nb', '/betania/line-out/en?k=key', '/listen', '/design']) {
      const res = await get(t.app, TEAM, path);
      assert.equal(res.statusCode, 301, path);
      assert.equal(res.headers.location, `https://${MAIN}${path}`, path);
    }
    await t.app.close();
  });
});

describe('main site: /team moves to the team host', () => {
  it('moves every /team address with its path and query (301)', async () => {
    const t = await teamApp(true);
    const cases: [string, string][] = [
      ['/team', '/'],
      ['/team/', '/'],
      ['/team/members', '/members'],
      ['/team/glossary', '/glossary'],
      ['/team/settings', '/settings'],
      ['/team/settings?x=1', '/settings?x=1'],
      ['/team/qr', '/qr'],
      ['/team/invite?token=abc%2Bdef', '/invite?token=abc%2Bdef'],
      ['/team/reset?token=xyz', '/reset?token=xyz'],
      ['/team/anything/else?a=1&b=2', '/anything/else?a=1&b=2'],
    ];
    for (const [from, to] of cases) {
      const res = await get(t.app, MAIN, from);
      assert.equal(res.statusCode, 301, from);
      assert.equal(res.headers.location, `${TEAM_ORIGIN}${to}`, from);
    }
    await t.app.close();
  });

  it('leaves everything else on the main site where it was', async () => {
    const t = await teamApp(true);
    for (const path of ['/teams', '/teamx/y', '/betania', '/api/auth/state', '/health']) {
      assert.notEqual((await get(t.app, MAIN, path)).statusCode, 301, path);
    }
    assert.equal((await get(t.app, MAIN, '/api/auth/state')).statusCode, 200);
    await t.app.close();
  });

  it('without TEAM_ORIGIN, /team stays where it is and nothing moves', async () => {
    const t = await teamApp(false);
    for (const path of ['/team', '/team/settings', '/team/invite?token=abc']) {
      const res = await get(t.app, MAIN, path);
      assert.notEqual(res.statusCode, 301, path);
      assert.equal(res.headers.location, undefined, path);
    }
    // No other host is special either.
    assert.notEqual((await get(t.app, TEAM, '/betania')).statusCode, 301);
    assert.equal((await get(t.app, TEAM, '/manifest.webmanifest')).headers['content-type']?.includes('manifest+json') ?? false, false);
    await t.app.close();
  });
});

describe('team host: sign-in and links', () => {
  it('keeps the session cookie on the host that set it, and signs in on the team host', async () => {
    const t = await teamApp(true);
    const first = await post(t.app, TEAM, '/api/auth/first-run', OWNER);
    assert.equal(first.statusCode, 201);
    const setCookie = ([] as string[]).concat(first.headers['set-cookie'] ?? []).find((c) => c.startsWith('sv_session='));
    assert.ok(setCookie);
    assert.doesNotMatch(setCookie, /domain=/i, 'host-only: not shared with the main site or listeners');
    const me = await get(t.app, TEAM, '/api/auth/me', sessionCookie(first));
    assert.equal(me.statusCode, 200);

    const signIn = await post(t.app, TEAM, '/api/auth/sign-in', { email: OWNER.email, password: OWNER.password });
    assert.equal(signIn.statusCode, 200);
    await t.app.close();
  });

  it('emails invitation and reset links on the team host', async () => {
    const t = await teamApp(true);
    const cookie = sessionCookie(await post(t.app, TEAM, '/api/auth/first-run', OWNER));
    assert.equal((await post(t.app, TEAM, '/api/team/invitations', { email: 'op@betania.no', role: 'operator' }, cookie)).statusCode, 201);
    assert.match(t.mailer.lastTo('op@betania.no')?.text ?? '', new RegExp(`${TEAM_ORIGIN}/invite\\?token=`));
    assert.equal((await post(t.app, TEAM, '/api/auth/password-reset/request', { email: OWNER.email })).statusCode, 200);
    assert.match(t.mailer.lastTo(OWNER.email)?.text ?? '', new RegExp(`${TEAM_ORIGIN}/reset\\?token=`));
    await t.app.close();
  });

  it('without TEAM_ORIGIN, emails keep the /team links', async () => {
    const t = await teamApp(false);
    const cookie = sessionCookie(await post(t.app, MAIN, '/api/auth/first-run', OWNER));
    await post(t.app, MAIN, '/api/team/invitations', { email: 'op@betania.no', role: 'operator' }, cookie);
    assert.match(t.mailer.lastTo('op@betania.no')?.text ?? '', /https:\/\/next\.sanctuaryvoice\.com\/team\/invite\?token=/);
    await t.app.close();
  });

  it('the front page links the team to its own host', () => {
    const template = '<a href="{{teamUrl}}">Team</a>{{churchCard}}';
    const on = renderFrontPage(template, { locale: 'en', baseUrl: `https://${MAIN}`, contactEmail: null, teamUrl: TEAM_ORIGIN });
    assert.equal([...on.matchAll(new RegExp(`href="${TEAM_ORIGIN}"`, 'g'))].length, 2);
    const off = renderFrontPage(template, { locale: 'en', baseUrl: `https://${MAIN}`, contactEmail: null });
    assert.equal([...off.matchAll(/href="\/team"/g)].length, 2);
  });
});

/** A software passkey (ES256) that answers a sign-in the way a browser does, from a given origin. */
function softwarePasskey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  // COSE_Key {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}, CBOR by hand.
  const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x, Buffer.from([0x22, 0x58, 0x20]), y]);
  const credentialId = Buffer.from('software-passkey-1').toString('base64url');
  let counter = 0;
  return {
    credentialId,
    cose: new Uint8Array(cose),
    answer(challenge: string, origin: string, rpId: string) {
      counter++;
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const flags = Buffer.from([0x05]); // user present + verified
      const count = Buffer.alloc(4);
      count.writeUInt32BE(counter);
      const authData = Buffer.concat([createHash('sha256').update(rpId).digest(), flags, count]);
      const signature = sign('sha256', Buffer.concat([authData, createHash('sha256').update(clientData).digest()]), privateKey);
      return {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: clientData.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') },
      };
    },
  };
}

describe('team host: passkeys with the real verifier', () => {
  it('accepts a passkey of sanctuaryvoice.com from the team host and from the main site, and nothing else', async () => {
    const config = testConfig({ TEAM_ORIGIN, PUBLIC_BASE_URL: 'https://sanctuaryvoice.com' });
    const ctx = createContext({ config, db: openDatabase(':memory:'), log: createLogger({ level: 'silent' }) }, { mailer: new MemoryMailer(), lingerMs: 0 });
    assert.deepEqual(ctx.webauthn.origins, ['https://sanctuaryvoice.com', TEAM_ORIGIN]);
    assert.equal(ctx.webauthn.rpId, 'sanctuaryvoice.com');
    const app = await buildApp(ctx, { shell: SHELL });
    await app.ready();

    const first = await post(app, TEAM, '/api/auth/first-run', OWNER);
    const accountId = first.json<{ account: { id: string } }>().account.id;
    const key = softwarePasskey();
    ctx.passkeys.save({ accountId, credentialId: key.credentialId, publicKey: key.cose, counter: 0, name: 'Laptop' });

    const attempt = async (host: string, origin: string): Promise<number> => {
      const options = await post(app, host, '/api/auth/passkeys/auth/options', {});
      const wac = (options.cookies as { name: string; value: string }[]).find((c) => c.name === 'sv_wac');
      assert.ok(wac);
      const { challenge } = options.json<{ challenge: string }>();
      const res = await post(app, host, '/api/auth/passkeys/auth', { response: key.answer(challenge, origin, 'sanctuaryvoice.com') }, `sv_wac=${wac.value}`);
      return res.statusCode;
    };
    assert.equal(await attempt(TEAM, TEAM_ORIGIN), 200, 'signed in on the team host');
    assert.equal(await attempt('sanctuaryvoice.com', 'https://sanctuaryvoice.com'), 200, 'still signed in on the main site during the move');
    assert.equal(await attempt(TEAM, 'https://evil.example'), 401, 'another origin is refused');
    await app.close();
  });
});

describe('worship bridge on the main site', () => {
  it('answers the bridge exactly as without TEAM_ORIGIN', async () => {
    const without = await teamApp(false);
    const withIt = await teamApp(true);
    for (const t of [without, withIt]) await post(t.app, MAIN, '/api/auth/first-run', OWNER);
    const calls: [string, string, object | null][] = [
      ['POST', '/api/bridge/pair', { code: 'ZZZZZZ', churchName: 'x' }],
      ['GET', '/api/bridge/events', null],
      ['GET', '/api/bridge/status', null],
      ['GET', '/socket.io/?EIO=4&transport=polling', null],
    ];
    for (const [method, url, payload] of calls) {
      const a = await without.app.inject({ method: method as 'GET', url, headers: { host: MAIN }, ...(payload ? { payload } : {}) });
      const b = await withIt.app.inject({ method: method as 'GET', url, headers: { host: MAIN }, ...(payload ? { payload } : {}) });
      assert.equal(b.statusCode, a.statusCode, url);
      assert.equal(b.body, a.body, url);
      assert.notEqual(b.statusCode, 301, url);
    }
    await without.app.close();
    await withIt.app.close();
  });
});

describe('team host helpers', () => {
  it('strips only a real /team prefix', () => {
    assert.equal(withoutTeamPrefix('/team'), '/');
    assert.equal(withoutTeamPrefix('/team/'), '/');
    assert.equal(withoutTeamPrefix('/team/settings'), '/settings');
    assert.equal(withoutTeamPrefix('/teams'), null);
    assert.equal(withoutTeamPrefix('/betania/team'), null);
  });

  it('finds the icon links in the real shell (client/index.html)', () => {
    const real = readFileSync(new URL('../../../client/index.html', import.meta.url), 'utf8');
    const html = teamShell(real);
    assert.ok(html.includes(TEAM_ROOT_META));
    assert.ok(html.includes('href="/icons/team.svg"') && html.includes('href="/icons/team-apple-touch-icon.png"'));
  });

  it('marks the shell and gives it the team icons', () => {
    const html = teamShell(SHELL);
    assert.ok(html.includes(TEAM_ROOT_META));
    assert.ok(html.includes('/icons/team.svg'));
    assert.ok(!html.includes('/icons/icon.svg'));
  });
});
