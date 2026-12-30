import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto';
import { WebSocket } from 'ws';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { freshApp, listenerTicketParam, type LiveOverrides, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import { decrypt } from '../push/web-push.ts';
import { isPushEndpoint } from '../push/start-notice.ts';

const MINUTE = 60_000;

/** A phone's browser: its keys, and how it opens what arrives. */
function phone(name: string) {
  const ecdh = createECDH('prime256v1');
  const p256dh = ecdh.generateKeys().toString('base64url');
  const auth = randomBytes(16).toString('base64url');
  return { endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh, auth }, open: (body: Buffer) => JSON.parse(decrypt(body, ecdh.getPrivateKey(), auth)) as Record<string, string> };
}
interface Pushed { url: string; authorization: string; body: Buffer }

/** Closed when its test ends, also a failing one: a running service would keep the process alive. */
async function stand(test: TestContext, answer: (url: string) => number = () => 201) {
  const pushed: Pushed[] = [];
  const clock = { now: Date.parse('2027-01-03T10:00:00+01:00') };
  const live: LiveOverrides = {
    engineFactory: () => new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' }),
    transportFactory: () => new MockTransport(),
    pumpScheduler: { start: () => () => undefined },
    startNotice: {
      announceAfterMs: 5,
      now: () => clock.now,
      fetch: ((url: string, init: { headers: Record<string, string>; body: Uint8Array }) => {
        pushed.push({ url, authorization: init.headers['authorization'] ?? '', body: Buffer.from(init.body) });
        return Promise.resolve(new Response(null, { status: answer(url) }));
      }) as unknown as typeof fetch,
    },
  };
  const t = await freshApp({}, live);
  test.after(async () => {
    for (const c of t.ctx.churches.list()) await t.ctx.live.stop(c.id);
    await t.app.close();
  });
  const church = t.ctx.churches.create({ name: 'Betania', slug: 'betania' });
  t.ctx.churchLanguages.set(church.id, [{ code: 'nb' }, { code: 'en' }]);
  const ask = (p: ReturnType<typeof phone>, language: string, deviceCode: string | null = null) =>
    t.app.inject({ method: 'POST', url: '/api/churches/betania/notify', payload: { endpoint: p.endpoint, keys: p.keys, language, deviceCode } });
  const settle = () => new Promise((r) => setTimeout(r, 40));
  return { t, churchId: church.id, pushed, clock, ask, settle };
}
async function listenerSocket(t: TestApp, device: string): Promise<WebSocket> {
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = t.app.server.address() as AddressInfo;
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=betania&role=listener&language=nb&device=${device}${listenerTicketParam(t.ctx, 'betania', device)}`);
  await once(ws, 'open');
  return ws;
}

describe('NEXT-START-NOTICE: a notification when the translation starts', () => {
  it('reaches each phone in its own language, signed with the key the page was given', async (test) => {
    const s = await stand(test);
    const [a, b] = [phone('a'), phone('b')];
    assert.equal((await s.ask(a, 'nb')).statusCode, 200);
    assert.equal((await s.ask(b, 'en')).statusCode, 200);
    await s.t.ctx.live.start(s.churchId);
    await s.settle();
    assert.equal(s.pushed.length, 2);
    const to = (p: ReturnType<typeof phone>) => p.open(s.pushed.find((x) => x.url === p.endpoint)?.body ?? Buffer.alloc(0));
    assert.deepEqual(to(a), { title: 'Betania', body: 'Oversettelsen har startet. Trykk for å lytte.', url: '/betania', icon: '/icons/icon-192.png' });
    assert.equal(to(b)['body'], 'The translation has started. Tap to listen.');

    const { pushKey } = (await s.t.app.inject({ method: 'GET', url: '/api/churches/betania' })).json<{ pushKey: string }>();
    const [, jwt = '', k] = /^vapid t=(\S+), k=(\S+)$/.exec(s.pushed[0]?.authorization ?? '') ?? [];
    assert.equal(k, pushKey);
    const [h = '', c = '', sig = ''] = jwt.split('.');
    const raw = Buffer.from(pushKey, 'base64url');
    const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
    assert.equal(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), true);
    assert.equal((JSON.parse(Buffer.from(c, 'base64url').toString()) as { aud: string }).aud, 'https://web.push.apple.com');
  });

  it('is sent once per event: a stop and start is the same event, one well after is a new one', async (test) => {
    const s = await stand(test);
    await s.ask(phone('a'), 'nb');
    await s.t.ctx.live.start(s.churchId);
    await s.settle();
    s.clock.now += 90 * MINUTE;
    await s.t.ctx.live.stop(s.churchId);
    s.clock.now += 5 * MINUTE;
    await s.t.ctx.live.start(s.churchId);
    await s.settle();
    assert.equal(s.pushed.length, 1);
    await s.t.ctx.live.stop(s.churchId);
    s.clock.now += 45 * MINUTE;
    await s.t.ctx.live.start(s.churchId);
    await s.settle();
    assert.equal(s.pushed.length, 2);
  });

  it('is not sent for a start stopped within its first minute', async (test) => {
    const s = await stand(test);
    await s.ask(phone('a'), 'nb');
    await s.t.ctx.live.start(s.churchId);
    await s.t.ctx.live.stop(s.churchId);
    await s.settle();
    assert.equal(s.pushed.length, 0);
  });

  it('leaves out the phone whose page is open in front of the person', async (test) => {
    const s = await stand(test);
    await s.ask(phone('open'), 'nb', 'AAAA');
    await s.ask(phone('closed'), 'nb', 'BBBB');
    const ws = await listenerSocket(s.t, 'AAAA');
    ws.send(JSON.stringify({ t: 'diag', state: { visible: true, playing: false } }));
    const seen = (): boolean => s.t.ctx.hub.listeners(s.churchId).some((l) => l.diag?.['visible'] === true);
    for (let i = 0; i < 100 && !seen(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(seen(), true);
    await s.t.ctx.live.start(s.churchId);
    await s.settle();
    assert.deepEqual(s.pushed.map((p) => p.url), ['https://web.push.apple.com/closed']);
    ws.close();
  });

  it('forgets a phone that is gone or that asked to be left alone', async (test) => {
    const s = await stand(test, (url) => (url.endsWith('gone') ? 410 : 201));
    const quiet = phone('quiet');
    await s.ask(phone('gone'), 'nb');
    await s.ask(quiet, 'nb');
    assert.equal((await s.t.app.inject({ method: 'POST', url: '/api/churches/betania/notify/off', payload: { endpoint: quiet.endpoint } })).statusCode, 200);
    assert.equal(await s.t.ctx.startNotice.announce(s.churchId), 0);
    s.clock.now += 60 * MINUTE;
    await s.t.ctx.startNotice.announce(s.churchId);
    assert.deepEqual(s.pushed.map((p) => p.url), ['https://web.push.apple.com/gone']);
  });

  it('calls only the browsers’ own push services', async (test) => {
    for (const url of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-am3p.notify.windows.com/w/?token=x']) assert.equal(isPushEndpoint(url), true, url);
    for (const url of ['http://web.push.apple.com/x', 'https://example.com/x', 'https://web.push.apple.com.example.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com:8443/x', 'https://a@web.push.apple.com/x', 'x']) assert.equal(isPushEndpoint(url), false, url);
    const s = await stand(test);
    assert.equal((await s.ask({ ...phone('a'), endpoint: 'https://example.com/a' }, 'nb')).statusCode, 400);
    assert.equal((await s.ask({ ...phone('a'), keys: { p256dh: 'AAAA', auth: 'AAAA' } }, 'nb')).statusCode, 400);
  });
});
