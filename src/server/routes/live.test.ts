import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { listenerTicketParam, freshApp, type LiveOverrides, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import type { ServiceSnapshot } from '../live/service.ts';
import type { ServerMessage } from '../live/realtime.ts';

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
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

const OWNER = { churchName: 'Betania', email: 'owner@betania.no', displayName: 'Noah', password: 'owner-password-1' };

/** Mock live seams shared by a test so it can inspect the transport. */
function mockLive(): LiveOverrides & { transport: MockTransport } {
  const transport = new MockTransport();
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return {
    transport,
    engineFactory: () => engine,
    transportFactory: () => transport,
    pumpScheduler: { start: () => () => undefined },
  };
}

async function owner(t: TestApp) {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]); // the event's languages
  return jar;
}
function churchSlug(t: TestApp): string {
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return church.slug;
}

describe('live routes: operator control', () => {
  it('requires a signed-in operator to start', async () => {
    const t = await freshApp({}, mockLive());
    const res = await inj(t.app, makeJar(), 'POST', '/api/live/start');
    assert.equal(res.statusCode, 401);
    await t.app.close();
  });

  it('starts, reports state, and stops the service', async () => {
    const t = await freshApp({}, mockLive());
    const jar = await owner(t);

    const start = await inj(t.app, jar, 'POST', '/api/live/start');
    assert.equal(start.statusCode, 200);
    assert.equal(start.json<{ state: ServiceSnapshot }>().state.running, true);

    const state = await inj(t.app, jar, 'GET', '/api/live/state');
    assert.equal(state.json<{ state: ServiceSnapshot }>().state.running, true);

    const stop = await inj(t.app, jar, 'POST', '/api/live/stop');
    assert.equal(stop.json<{ state: ServiceSnapshot }>().state.running, false);
    await t.app.close();
  });

  it('mints an operator LiveKit token scoped to the church room', async () => {
    const t = await freshApp({}, mockLive());
    const jar = await owner(t);
    const res = await inj(t.app, jar, 'GET', '/api/live/operator-token');
    assert.equal(res.statusCode, 200);
    const body = res.json<{ livekit: { token: string; room: string; url: string } }>();
    assert.ok(body.livekit.token.length > 10);
    assert.ok(body.livekit.room.startsWith('church_'));
    await t.app.close();
  });
});

describe('live routes: operator monitor', () => {
  const grantOf = (token: string): { sub?: string; video: { canPublish?: boolean; canSubscribe?: boolean; hidden?: boolean } } =>
    JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: string; video: { canPublish?: boolean; canSubscribe?: boolean; hidden?: boolean } };

  it('requires a signed-in team member', async () => {
    const t = await freshApp({}, mockLive());
    const res = await inj(t.app, makeJar(), 'GET', '/api/live/monitor-token');
    assert.equal(res.statusCode, 401);
    await t.app.close();
  });

  it('mints a hidden, subscribe-only token with its own identity per tab', async () => {
    const t = await freshApp({}, mockLive());
    const jar = await owner(t);
    const a = await inj(t.app, jar, 'GET', '/api/live/monitor-token');
    const b = await inj(t.app, jar, 'GET', '/api/live/monitor-token');
    assert.equal(a.statusCode, 200);
    const bodyA = a.json<{ livekit: { token: string; room: string }; identity: string }>();
    const bodyB = b.json<{ identity: string }>();
    const grant = grantOf(bodyA.livekit.token);
    assert.equal(grant.video.canPublish, false, 'a monitor never publishes, so it can never feed the microphone');
    assert.equal(grant.video.canSubscribe, true);
    assert.equal(grant.video.hidden, true);
    assert.match(bodyA.identity, /^monitor-/);
    assert.notEqual(bodyA.identity, bodyB.identity);
    assert.ok(bodyA.livekit.room.startsWith('church_'));
    await t.app.close();
  });

  it('starts no stream and counts as no listener', async () => {
    const t = await freshApp({}, mockLive());
    const jar = await owner(t);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    await inj(t.app, jar, 'GET', '/api/live/monitor-token');
    const state = (await inj(t.app, jar, 'GET', '/api/live/state')).json<{ state: ServiceSnapshot }>().state;
    assert.equal(state.languages.filter((l) => l.active).length, 0, 'no paid stream opened for the monitor');
    assert.equal(t.ctx.hub.countListeners(church.id), 0);
    await t.app.close();
  });
});

describe('live routes: listener token', () => {
  it('exchanges a language for a listener token and a realtime path', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    const slug = churchSlug(t);

    const res = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'en' } });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ deviceCode: string; livekit: { track: string }; realtimePath: string }>();
    assert.match(body.deviceCode, /^[0-9A-Za-z]{4,}$/);
    assert.equal(body.livekit.track, 'tr_en');
    assert.match(body.realtimePath, /role=listener/);
    assert.match(body.realtimePath, /language=en/);
    await t.app.close();
  });

  it('refuses a language that is not one of the event languages', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    const res = await t.app.inject({ method: 'POST', url: `/api/churches/${churchSlug(t)}/listen`, payload: { language: 'de' } });
    assert.equal(res.statusCode, 400);
    await t.app.close();
  });

  it('GEMINI-SAVE: a phone that still asks for a voice gets the language\'s one track', async () => {
    const t = await freshApp({ LIVEKIT_URL: 'wss://demo.livekit.cloud', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' }, mockLive());
    await owner(t);
    const slug = churchSlug(t);
    for (const voice of ['Charon', 'Kore', 'Somebody', null, undefined]) {
      const res = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'en', voice } });
      assert.equal(res.statusCode, 200);
      const body = res.json<{ livekit: { track: string }; realtimePath: string }>();
      assert.equal(body.livekit.track, 'tr_en');
      assert.doesNotMatch(body.realtimePath, /voice=/);
    }
    await t.app.close();
  });


  it('returns 404 for an unknown church address', async () => {
    const t = await freshApp({}, mockLive());
    const res = await t.app.inject({ method: 'POST', url: '/api/churches/no-such-church/listen', payload: { language: 'en' } });
    assert.equal(res.statusCode, 404);
    await t.app.close();
  });
});

describe('live realtime channel (WebSocket)', () => {
  it('registers a listener as a consumer while connected and drops it on close', async () => {
    const live = mockLive();
    const t = await freshApp({}, live);
    const jar = await owner(t);
    const slug = churchSlug(t);
    await inj(t.app, jar, 'POST', '/api/live/start'); // service must run for a consumer to start a session

    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=en&device=ABCD${listenerTicketParam(t.ctx, slug, 'ABCD')}`);
    const received: ServerMessage[] = [];
    ws.on('message', (data) => received.push(JSON.parse((data as Buffer).toString('utf8')) as ServerMessage));
    await once(ws, 'open');

    // The handshake sends hello + current state immediately.
    await waitFor(() => received.some((m) => m.t === 'hello'));
    assert.ok(received.some((m) => m.t === 'state'));

    // Connecting registers the consumer, which opens the 'en' language session.
    await waitFor(() => t.ctx.live.snapshot(t.ctx.churches.list()[0]?.id ?? '').languages.some((l) => l.language === 'en'));
    assert.ok(live.transport.tracks.has('en'));

    ws.close();
    await once(ws, 'close');
    await waitFor(() => t.ctx.live.snapshot(t.ctx.churches.list()[0]?.id ?? '').languages.length === 0);
    await t.app.close();
  });
});

describe('live realtime channel: what may connect', () => {
  async function closeReason(t: TestApp, query: string): Promise<string> {
    if (!t.app.server.listening) await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?${query}`);
    const [, reason] = (await once(ws, 'close')) as [number, Buffer];
    return reason.toString('utf8');
  }

  it('refuses the worship role (the worship app uses the bridge)', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    assert.equal(await closeReason(t, `church=${churchSlug(t)}&role=worship&language=en`), 'bad parameters');
    await t.app.close();
  });

  it('refuses a listener without the ticket from /listen, or with another device’s ticket', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    const slug = churchSlug(t);
    assert.equal(await closeReason(t, `church=${slug}&role=listener&language=en&device=NOTIX1`), 'not authorised');
    assert.equal(await closeReason(t, `church=${slug}&role=listener&language=en&device=NOTIX2${listenerTicketParam(t.ctx, slug, 'OTHER9')}`), 'not authorised');
    assert.equal(await closeReason(t, `church=${slug}&role=listener&language=en${listenerTicketParam(t.ctx, slug, 'NODEV1')}`), 'not authorised');
    await t.app.close();
  });

  it('refuses a language that is not one of the event languages', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    assert.equal(await closeReason(t, `church=${churchSlug(t)}&role=listener&language=de&device=LANG1`), 'unknown language');
    await t.app.close();
  });

  it('closes a connection that sends an oversized message', async () => {
    const t = await freshApp({}, mockLive());
    await owner(t);
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${churchSlug(t)}&role=listener&language=en&device=BIG1${listenerTicketParam(t.ctx, churchSlug(t), 'BIG1')}`);
    await once(ws, 'open');
    ws.send('x'.repeat(32 * 1024));
    const [code] = (await once(ws, 'close')) as [number];
    assert.equal(code, 1009); // message too big
    await t.app.close();
  });

  it('ignores a switch to a language that is not one of the event languages', async () => {
    const t = await freshApp({}, mockLive());
    const jar = await owner(t);
    const slug = churchSlug(t);
    const churchId = t.ctx.churches.list()[0]?.id ?? '';
    await inj(t.app, jar, 'POST', '/api/live/start');
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=en&device=SWAP1${listenerTicketParam(t.ctx, slug, 'SWAP1')}`);
    await once(ws, 'open');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'en'));
    ws.send(JSON.stringify({ t: 'subscribe', language: 'de' }));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(t.ctx.live.snapshot(churchId).languages.map((l) => l.language), ['en']);
    ws.close();
    await once(ws, 'close');
    await t.app.close();
  });
});

describe('GEMINI-SAVE one session per language', () => {
  it('whatever voice phones ask for; the team\'s choice is stored and applied', async () => {
    const live = mockLive();
    const t = await freshApp({}, live);
    const jar = await owner(t);
    const slug = churchSlug(t);
    const churchId = t.ctx.churches.list()[0]?.id ?? '';
    await inj(t.app, jar, 'POST', '/api/live/start');
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const phones: WebSocket[] = [];
    const got: string[] = [];
    for (const [device, voice] of [['VOIA', '&voice=Charon'], ['VOIB', '&voice=Kore'], ['VOIC', '']] as const) {
      const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=en&device=${device}${voice}${listenerTicketParam(t.ctx, slug, device)}`);
      ws.on('message', (raw: Buffer) => {
        const m = JSON.parse(raw.toString()) as { t: string; command?: string };
        if (m.t === 'command' && m.command !== undefined) got.push(`${device}:${m.command}`);
      });
      await once(ws, 'open');
      phones.push(ws);
    }
    await waitFor(() => t.ctx.live.snapshot(churchId).languages[0]?.consumers === 3);
    assert.deepEqual([...live.transport.tracks.keys()], ['en']);

    // An older page picks a voice mid-service: no second session, and it is told to reconnect to the language's track.
    phones[2]?.send(JSON.stringify({ t: 'subscribe', language: 'en', voice: 'Charon' }));
    await waitFor(() => got.length === 1);
    assert.deepEqual(got, ['VOIC:reconnect']);
    assert.deepEqual([...live.transport.tracks.keys()], ['en']);
    assert.equal(t.ctx.live.snapshot(churchId).languages.length, 1);

    // The team's choice: stored with the language, and the running session follows on the same track.
    const put = await inj(t.app, jar, 'PUT', '/api/live/voice', { language: 'en', voice: 'Charon' });
    assert.equal(put.statusCode, 200);
    assert.equal(t.ctx.live.snapshot(churchId).languages[0]?.voice, 'Charon');
    assert.equal(live.transport.opened.length, 1);
    // Saving the language list again keeps the voice.
    t.ctx.churchLanguages.set(churchId, [{ code: 'de' }, { code: 'en' }]);
    assert.deepEqual(t.ctx.churchLanguages.list(churchId).map((l) => [l.code, l.voice]), [['de', null], ['en', 'Charon']]);
    assert.equal((await inj(t.app, jar, 'PUT', '/api/live/voice', { language: 'en', voice: 'Somebody' })).statusCode, 400);
    assert.equal((await inj(t.app, jar, 'PUT', '/api/live/voice', { language: 'sw', voice: null })).statusCode, 400);
    assert.equal((await t.app.inject({ method: 'PUT', url: '/api/live/voice', payload: { language: 'en', voice: null } })).statusCode, 401);

    for (const ws of phones) {
      ws.close();
      await once(ws, 'close');
    }
    await t.app.close();
  });
});

describe('live realtime channel: people who arrive before the service starts', () => {
  it('opens the language of a listener who was already waiting when Start is pressed', async () => {
    const live = mockLive();
    const t = await freshApp({}, live);
    const jar = await owner(t);
    const slug = churchSlug(t);
    const churchId = t.ctx.churches.list()[0]?.id ?? '';

    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=en&device=WAIT${listenerTicketParam(t.ctx, slug, 'WAIT')}`);
    await once(ws, 'open');
    await waitFor(() => t.ctx.hub.countListeners(churchId) === 1);
    assert.equal(t.ctx.live.snapshot(churchId).languages.length, 0); // nothing translates before Start

    await inj(t.app, jar, 'POST', '/api/live/start');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'en'));

    // And the session closes again when that person leaves.
    ws.close();
    await once(ws, 'close');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.length === 0);
    await t.app.close();
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}
