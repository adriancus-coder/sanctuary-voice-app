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
import type { ServerMessage, ListenerInfo } from '../live/realtime.ts';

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
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

function mockLive(): LiveOverrides {
  const transport = new MockTransport();
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}

const OWNER = { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' };
async function setup(t: TestApp): Promise<{ jar: ReturnType<typeof makeJar>; slug: string; port: number }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: [{ code: 'nb' }, { code: 'en' }] });
  await inj(t.app, jar, 'POST', '/api/live/start');
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const slug = t.ctx.churches.list()[0]?.slug ?? '';
  return { jar, slug, port: (t.app.server.address() as AddressInfo).port };
}
function connectListener(t: TestApp, port: number, slug: string, lang: string, device: string): { ws: WebSocket; received: ServerMessage[] } {
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=${lang}&device=${device}${listenerTicketParam(t.ctx, slug, device)}`);
  const received: ServerMessage[] = [];
  ws.on('message', (d) => received.push(JSON.parse((d as Buffer).toString('utf8')) as ServerMessage));
  return { ws, received };
}
async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('operator: listeners panel', () => {
  it('sees a connected listener, its reported problem, and can mark it resolved', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, slug, port } = await setup(t);
    const { ws } = connectListener(t, port, slug, 'nb', 'AB12');
    await once(ws, 'open');
    await waitFor(() => t.ctx.hub.listeners(t.ctx.churches.list()[0]?.id ?? '').length === 1);

    ws.send(JSON.stringify({ t: 'problem', state: { reason: 'no sound' } }));
    await waitFor(() => t.ctx.hub.listeners(t.ctx.churches.list()[0]?.id ?? '')[0]?.problem === true);

    const list = await inj(t.app, jar, 'GET', '/api/live/listeners');
    const body = list.json<{ listeners: ListenerInfo[] }>();
    assert.equal(body.listeners.length, 1);
    assert.equal(body.listeners[0]?.language, 'nb');
    assert.equal(body.listeners[0].problem, true);

    const code = body.listeners[0].deviceCode;
    await inj(t.app, jar, 'POST', `/api/live/listeners/${code}/resolve`);
    assert.equal(t.ctx.hub.listeners(t.ctx.churches.list()[0]?.id ?? '')[0]?.problem, false);

    ws.close();
    await t.app.close();
  });
});

describe('operator: quick signals and commands', () => {
  it('sends a quick signal in the listener’s language and a reload command', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, slug, port } = await setup(t);
    const { ws, received } = connectListener(t, port, slug, 'nb', 'CD34');
    await once(ws, 'open');
    await waitFor(() => received.some((m) => m.t === 'hello'));

    const sig = await inj(t.app, jar, 'POST', '/api/live/signals/stand');
    assert.equal(sig.statusCode, 200);
    await waitFor(() => received.some((m) => m.t === 'signal'));
    const signal = received.find((m) => m.t === 'signal');
    assert.ok(signal);
    assert.equal(signal.text, 'Vi reiser oss');

    await inj(t.app, jar, 'POST', '/api/live/command', { target: 'all', command: 'reload' });
    await waitFor(() => received.some((m) => m.t === 'command' && m.command === 'reload'));

    ws.close();
    await t.app.close();
  });
});

describe('operator: commands for the whole room', () => {
  it('reconnects every phone with sound on and reloads every listener, saying how many', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, slug, port } = await setup(t);
    const churchId = t.ctx.churches.list()[0]?.id ?? '';
    const on = connectListener(t, port, slug, 'nb', 'ON11');
    const off = connectListener(t, port, slug, 'en', 'OFF1');
    await Promise.all([once(on.ws, 'open'), once(off.ws, 'open')]);
    on.ws.send(JSON.stringify({ t: 'diag', state: { playing: true, visible: true } }));
    off.ws.send(JSON.stringify({ t: 'diag', state: { playing: false, visible: true } }));
    await waitFor(() => t.ctx.hub.listeners(churchId).filter((l) => l.diag !== null).length === 2);

    const reconnect = await inj(t.app, jar, 'POST', '/api/live/command-all', { command: 'reconnect' });
    assert.equal(reconnect.statusCode, 200);
    assert.equal(reconnect.json<{ devices: number }>().devices, 1);
    await waitFor(() => on.received.some((m) => m.t === 'command' && m.command === 'reconnect'));
    const sent = on.received.find((m) => m.t === 'command');
    assert.ok(sent?.t === 'command' && typeof sent.data?.['delayMs'] === 'number');
    assert.ok(!off.received.some((m) => m.t === 'command'));

    const reload = await inj(t.app, jar, 'POST', '/api/live/command-all', { command: 'reload' });
    assert.equal(reload.json<{ devices: number }>().devices, 2);
    await waitFor(() => off.received.some((m) => m.t === 'command' && m.command === 'reload'));
    await waitFor(() => on.received.some((m) => m.t === 'command' && m.command === 'reload'));

    const bad = await inj(t.app, jar, 'POST', '/api/live/command-all', { command: 'test-tone' });
    assert.equal(bad.statusCode, 400);

    on.ws.close();
    off.ws.close();
    await t.app.close();
  });

  it('is for the team only', async () => {
    const t = await freshApp({}, mockLive());
    const res = await t.app.inject({ method: 'POST', url: '/api/live/command-all', payload: { command: 'reload' } });
    assert.equal(res.statusCode, 401);
    await t.app.close();
  });
});

describe('operator: block and limit', () => {
  it('blocks a device from listening', async () => {
    const t = await freshApp({}, mockLive());
    const jar = makeJar();
    await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
    await inj(t.app, jar, 'POST', '/api/live/block', { deviceCode: 'BAD1', blocked: true });

    const res = await t.app.inject({ method: 'POST', url: `/api/churches/${t.ctx.churches.list()[0]?.slug ?? ''}/listen`, payload: { language: 'nb', deviceCode: 'BAD1' } });
    assert.equal(res.statusCode, 403);
    await t.app.close();
  });

  it('refuses a new device when the service is full', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, slug, port } = await setup(t);
    await inj(t.app, jar, 'PATCH', '/api/team/settings', { listenerLimit: 1 });

    // One listener fills the single seat.
    const { ws } = connectListener(t, port, slug, 'nb', 'SEAT1');
    await once(ws, 'open');
    await waitFor(() => t.ctx.hub.countListeners(t.ctx.churches.list()[0]?.id ?? '') === 1);

    const res = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'nb' } });
    assert.equal(res.statusCode, 429);

    // An already-known device (reconnecting) is still allowed past the limit.
    const known = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'nb', deviceCode: 'SEAT1' } });
    assert.equal(known.statusCode, 200);

    ws.close();
    await t.app.close();
  });
});
