import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { LightMyRequestResponse } from 'fastify';
import { listenerTicketParam, freshApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import type { ServerMessage, ListenerInfo } from '../live/realtime.ts';
import { pruneListenerData, type ListenerDiagnostic } from '../live/operator-store.ts';
import type { DelaySample } from '../live/delay.ts';

const OWNER = { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' };

async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function setup() {
  let pump: () => void = () => undefined;
  const t = await freshApp(
    {},
    {
      engineFactory: () => new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' }),
      transportFactory: () => new MockTransport(),
      pumpScheduler: {
        start: (fn) => {
          pump = fn;
          return () => undefined;
        },
      },
      translator: null,
      voice: null,
    },
  );
  let cookie = '';
  const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object): Promise<LightMyRequestResponse> => {
    const res = await t.app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload } : {}) });
    const set = (res.cookies as { name: string; value: string }[]).filter((c) => c.value !== '');
    if (set.length > 0) cookie = set.map((c) => `${c.name}=${c.value}`).join('; ');
    return res;
  };
  await call('POST', '/api/auth/first-run', OWNER);
  await call('PUT', '/api/team/languages', { languages: [{ code: 'nb' }] });
  await call('POST', '/api/live/start');
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  const port = (t.app.server.address() as AddressInfo).port;
  const connect = async (device: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${church.slug}&role=listener&language=nb&device=${device}${listenerTicketParam(t.ctx, church.slug, device)}`);
    const received: ServerMessage[] = [];
    ws.on('message', (d) => received.push(JSON.parse((d as Buffer).toString('utf8')) as ServerMessage));
    await once(ws, 'open');
    await waitFor(() => received.some((m) => m.t === 'hello'));
    await waitFor(() => t.ctx.live.snapshot(church.id).languages.some((l) => l.language === 'nb' && l.active));
    return { ws, received };
  };
  return { t, call, church, connect, pump: () => { pump(); } };
}

interface Detail {
  listener: ListenerInfo | null;
  translation: { latencyMs: number | null; queuedMs: number } | null;
  series: DelaySample[];
  history: { name: string | null; services: number } | null;
  visits: ListenerDiagnostic[];
  blocked: boolean;
}

describe('per-listener delay, measured', () => {
  it('aligns clocks, stamps the audio, takes the phone’s report and keeps a series', async () => {
    const { t, call, church, connect, pump } = await setup();
    const { ws, received } = await connect('K7M2');

    // Clock alignment.
    ws.send(JSON.stringify({ t: 'ping', c: 1234 }));
    await waitFor(() => received.some((m) => m.t === 'pong'));
    const pong = received.find((m) => m.t === 'pong');
    assert.ok(pong);
    assert.equal(pong.c, 1234);
    assert.ok(Math.abs(pong.s - Date.now()) < 5000);

    // Audio leaves the server → the language's listeners get a mark.
    pump();
    await waitFor(() => received.some((m) => m.t === 'mark'));
    const mark = received.find((m) => m.t === 'mark');
    assert.ok(mark);
    assert.equal(mark.seq, 1);

    // The phone answers with its trip and playout buffer.
    ws.send(JSON.stringify({ t: 'played', seq: mark.seq, transitMs: 85, bufferMs: 140 }));
    await waitFor(() => t.ctx.hub.listeners(church.id)[0]?.delivery != null);
    assert.equal(t.ctx.hub.listeners(church.id)[0]?.delivery?.totalMs, 225);

    // A report from a phone with an unaligned clock is ignored, not shown.
    ws.send(JSON.stringify({ t: 'played', seq: 2, transitMs: -90000, bufferMs: 10 }));
    ws.send(JSON.stringify({ t: 'diag', state: { visible: true, playing: true, text: true, audioOk: true, ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36' } }));
    await waitFor(() => t.ctx.hub.listeners(church.id)[0]?.health.status === 'listening-reading');
    assert.equal(t.ctx.hub.listeners(church.id)[0]?.delivery?.totalMs, 225);

    await call('PUT', '/api/live/listeners/K7M2/name', { name: 'Maria, rândul 3' });
    const detail = (await call('GET', '/api/live/listeners/K7M2')).json<Detail>();
    assert.ok(detail.listener);
    assert.equal(detail.listener.name, 'Maria, rândul 3');
    assert.equal(detail.listener.health.device, 'Android 14 · Chrome 131');
    assert.equal(detail.listener.health.audioOk, true);
    assert.equal(detail.series.length, 1);
    assert.equal(detail.series[0]?.deliveryMs, 225);
    assert.ok(detail.translation);
    assert.equal(detail.blocked, false);

    // Leaving writes one visit to the device's history; the name survives to the next visit.
    ws.close();
    await waitFor(() => t.ctx.diagnostics.list(church.id, 'K7M2').length === 1);
    const visit = t.ctx.diagnostics.list(church.id, 'K7M2')[0];
    assert.ok(visit);
    assert.equal(visit.avgDeliveryMs, 225);
    assert.equal(visit.status, 'listening-reading');
    assert.equal(visit.device, 'Android 14 · Chrome 131');

    const again = await connect('K7M2');
    assert.equal(t.ctx.hub.listeners(church.id)[0]?.name, 'Maria, rândul 3');
    again.ws.close();
    await t.app.close();
  });

  it('forgets diagnostics after 30 days', async () => {
    const { t, church } = await setup();
    const day = 24 * 60 * 60 * 1000;
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
    const row = (daysAgo: number): ListenerDiagnostic => ({ connectedAt: at(daysAgo), disconnectedAt: at(daysAgo), language: 'nb', device: null, status: 'listening', problem: false, weak: false, delaySamples: 0, avgDeliveryMs: null, maxDeliveryMs: null });
    t.ctx.diagnostics.record(church.id, 'OLD1', row(31));
    t.ctx.diagnostics.record(church.id, 'NEW1', row(29));
    const removed = pruneListenerData({ diagnostics: t.ctx.diagnostics, deviceHistory: t.ctx.deviceHistory });
    assert.equal(removed.diagnostics, 1);
    assert.equal(t.ctx.diagnostics.list(church.id, 'OLD1').length, 0);
    assert.equal(t.ctx.diagnostics.list(church.id, 'NEW1').length, 1);
    await t.app.close();
  });

  it('gives a blocked device no realtime channel', async () => {
    const { t, call, church } = await setup();
    await call('POST', '/api/live/block', { deviceCode: 'BAD1', blocked: true });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${church.slug}&role=listener&language=nb&device=BAD1${listenerTicketParam(t.ctx, church.slug, 'BAD1')}`);
    const [code] = (await once(ws, 'close')) as [number];
    assert.equal(code, 1008);
    assert.equal(t.ctx.hub.countListeners(church.id), 0);
    await t.app.close();
  });
});
