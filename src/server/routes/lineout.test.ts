import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, type LiveOverrides, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';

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
type Jar = ReturnType<typeof makeJar>;
const inj = (app: FastifyInstance, jar: Jar, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

function live(): LiveOverrides {
  const transport = new MockTransport();
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}
async function setup(t: TestApp): Promise<{ jar: Jar; slug: string; churchId: string }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' });
  await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: [{ code: 'nb' }, { code: 'en' }] });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return { jar, slug: church.slug, churchId: church.id };
}
async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}
interface Links { outputs: { code: string; name: string; url: string; address: string; svg: string }[] }
const keyOf = (url: string): string => new URL(url).searchParams.get('k') ?? '';

describe('line-out', () => {
  it('gives the team one link and QR code per event language', async () => {
    const t = await freshApp({}, live());
    const { jar, slug } = await setup(t);
    assert.equal((await inj(t.app, makeJar(), 'GET', '/api/team/line-out')).statusCode, 401);

    const links = (await inj(t.app, jar, 'GET', '/api/team/line-out')).json<Links>();
    assert.deepEqual(links.outputs.map((o) => o.code), ['nb', 'en']);
    const en = links.outputs[1];
    assert.ok(en);
    assert.ok(en.url.startsWith(`https://next.sanctuaryvoice.com/${slug}/line-out/en?k=`));
    assert.ok(keyOf(en.url).length >= 16);
    assert.ok(en.svg.startsWith('<svg'));
    assert.equal(en.address.startsWith('http'), false);

    // The links stay the same until the owner replaces them.
    const again = (await inj(t.app, jar, 'GET', '/api/team/line-out')).json<Links>();
    assert.equal(again.outputs[1]?.url, en.url);
    const fresh = (await inj(t.app, jar, 'POST', '/api/team/line-out/reset')).json<Links>();
    assert.notEqual(fresh.outputs[1]?.url, en.url);
    await t.app.close();
  });

  it('joins only with the link key, only for an event language, and never publishes', async () => {
    const t = await freshApp({}, live());
    const { jar, slug } = await setup(t);
    const key = keyOf((await inj(t.app, jar, 'GET', '/api/team/line-out')).json<Links>().outputs[0]?.url ?? '');

    const wrong = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/line-out`, payload: { language: 'en', key: 'not-the-key' } });
    assert.equal(wrong.statusCode, 403);
    const other = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/line-out`, payload: { language: 'ru', key } });
    assert.equal(other.statusCode, 400);

    const ok = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/line-out`, payload: { language: 'en', key } });
    assert.equal(ok.statusCode, 200);
    const grant = ok.json<{ deviceCode: string; livekit: { token: string; track: string }; realtimePath: string }>();
    assert.equal(grant.livekit.track, 'tr_en');
    assert.ok(grant.realtimePath.includes('role=line-out'));
    const claims = JSON.parse(Buffer.from(grant.livekit.token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub: string; video: { canPublish: boolean; canSubscribe: boolean } };
    assert.deepEqual([claims.sub, claims.video.canPublish, claims.video.canSubscribe], [`out-${grant.deviceCode}`, false, true]);

    // After the owner replaces the links, the old key is refused.
    await inj(t.app, jar, 'POST', '/api/team/line-out/reset');
    const stale = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/line-out`, payload: { language: 'en', key } });
    assert.equal(stale.statusCode, 403);
    await t.app.close();
  });

  it('counts as a consumer of its language, is not a listener, and needs the key on the realtime channel', async () => {
    const t = await freshApp({}, live());
    const { jar, slug, churchId } = await setup(t);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const key = keyOf((await inj(t.app, jar, 'GET', '/api/team/line-out')).json<Links>().outputs[0]?.url ?? '');
    const grant = (await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/line-out`, payload: { language: 'en', key } })).json<{ realtimePath: string }>();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const base = `ws://127.0.0.1:${String((t.app.server.address() as AddressInfo).port)}`;

    const refused = new WebSocket(`${base}/api/live/ws?church=${slug}&role=line-out&language=en&device=ABCD`);
    const [code] = (await once(refused, 'close')) as [number];
    assert.equal(code, 1008);
    assert.equal(t.ctx.live.snapshot(churchId).languages.length, 0);

    const ws = new WebSocket(`${base}${grant.realtimePath}`);
    await once(ws, 'open');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'en'));
    assert.equal(t.ctx.hub.countListeners(churchId), 0);
    assert.deepEqual(t.ctx.hub.listeners(churchId).map((l) => [l.role, l.language]), [['line-out', 'en']]);

    ws.close();
    await once(ws, 'close');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.length === 0);
    await t.app.close();
  });
});
