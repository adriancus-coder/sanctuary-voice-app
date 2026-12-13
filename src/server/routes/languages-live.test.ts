/**
 * Adding a translation language while a service runs: the new language is valid
 * at once (listen + realtime), phones already open learn it without a reload,
 * and everyone already listening carries on undisturbed.
 */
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
type Jar = ReturnType<typeof makeJar>;
const inj = (app: FastifyInstance, jar: Jar, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

const OWNER = { churchName: 'Betania', email: 'owner@betania.no', displayName: 'Noah', password: 'owner-password-1' };

function mockLive(): LiveOverrides & { transport: MockTransport } {
  const transport = new MockTransport();
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return { transport, engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } };
}

async function setup(t: TestApp): Promise<{ jar: Jar; churchId: string; slug: string }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]); // the event's languages
  return { jar, churchId: church.id, slug: church.slug };
}

async function operatorJar(t: TestApp, owner: Jar): Promise<Jar> {
  await inj(t.app, owner, 'POST', '/api/team/invitations', { email: 'op@betania.no', role: 'operator' });
  const mail = t.mailer.lastTo('op@betania.no');
  assert.ok(mail);
  const m = /token=([^\s&"]+)/.exec(mail.text);
  assert.ok(m);
  const jar = makeJar();
  const accept = await inj(t.app, jar, 'POST', `/api/auth/invitations/${decodeURIComponent(m[1] ?? '')}/accept`, { displayName: 'Eli', password: 'operator-password-1' });
  assert.equal(accept.statusCode, 201);
  return jar;
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function listener(port: number, slug: string, t: TestApp, language: string, device: string): Promise<{ ws: WebSocket; received: ServerMessage[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=${language}&device=${device}${listenerTicketParam(t.ctx, slug, device)}`);
  const received: ServerMessage[] = [];
  ws.on('message', (data) => received.push(JSON.parse((data as Buffer).toString('utf8')) as ServerMessage));
  await once(ws, 'open');
  return { ws, received };
}

describe('adding a language while the service runs', () => {
  it('makes it valid at once and tells open phones, without disturbing current listeners', async () => {
    const live = mockLive();
    const t = await freshApp({}, live);
    const { jar, churchId, slug } = await setup(t);
    assert.equal((await inj(t.app, jar, 'POST', '/api/live/start')).statusCode, 200);
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;

    // Someone is already listening in English.
    const en = await listener(port, slug, t, 'en', 'ENG1');
    let closed = false;
    en.ws.on('close', () => (closed = true));
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'en' && l.active));

    // Spanish is not offered yet.
    const before = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'es' } });
    assert.equal(before.statusCode, 400);

    // The team adds Spanish mid-service.
    const add = await inj(t.app, jar, 'POST', '/api/team/languages', { code: 'es' });
    assert.equal(add.statusCode, 200);
    assert.deepEqual(add.json<{ languages: { code: string }[] }>().languages.map((l) => l.code), ['en', 'es']);

    // The open phone learns the new list on its realtime channel (its picker updates).
    await waitFor(() => en.received.some((m) => m.t === 'languages'));
    const update = en.received.find((m) => m.t === 'languages');
    assert.ok(update?.t === 'languages');
    assert.deepEqual(update.languages.map((l) => l.code), ['en', 'es']);
    assert.equal(update.languages.find((l) => l.code === 'es')?.nativeName, 'Español');

    // The service never stopped and the English listener was not touched.
    assert.equal(t.ctx.live.snapshot(churchId).running, true);
    assert.ok(t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'en' && l.active));
    assert.equal(closed, false);
    assert.ok(!en.received.some((m) => m.t === 'command'), 'no reload or reconnect is sent to listeners');

    // A newcomer can pick Spanish straight away, and its translation starts on demand.
    const grant = await t.app.inject({ method: 'POST', url: `/api/churches/${slug}/listen`, payload: { language: 'es' } });
    assert.equal(grant.statusCode, 200);
    assert.equal(grant.json<{ livekit: { track: string } }>().livekit.track, 'tr_es');
    const es = await listener(port, slug, t, 'es', 'ESP1');
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.some((l) => l.language === 'es' && l.active));
    assert.ok(live.transport.tracks.has('es'));

    // And a listener already open can switch to it on the same connection.
    en.ws.send(JSON.stringify({ t: 'subscribe', language: 'es' }));
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.every((l) => l.language === 'es'));

    en.ws.close();
    es.ws.close();
    await Promise.all([once(en.ws, 'close'), once(es.ws, 'close')]);
    await t.app.close();
  });

  it('lets an operator add a language, but only the owner replaces or removes them', async () => {
    const t = await freshApp({}, mockLive());
    const { jar: owner, churchId } = await setup(t);
    const op = await operatorJar(t, owner);

    const add = await inj(t.app, op, 'POST', '/api/team/languages', { code: 'es' });
    assert.equal(add.statusCode, 200);
    assert.deepEqual(t.ctx.churchLanguages.list(churchId).map((l) => l.code), ['en', 'es']);

    const replace = await inj(t.app, op, 'PUT', '/api/team/languages', { languages: [{ code: 'es' }] });
    assert.equal(replace.statusCode, 403);
    assert.deepEqual(t.ctx.churchLanguages.list(churchId).map((l) => l.code), ['en', 'es']);

    const anon = await inj(t.app, makeJar(), 'POST', '/api/team/languages', { code: 'de' });
    assert.equal(anon.statusCode, 401);
    await t.app.close();
  });

  it('adding a language the church already has changes nothing; a bad code is refused', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, churchId } = await setup(t);
    await inj(t.app, jar, 'POST', '/api/team/languages', { code: 'es' });
    const again = await inj(t.app, jar, 'POST', '/api/team/languages', { code: 'ES' });
    assert.equal(again.statusCode, 200);
    assert.deepEqual(t.ctx.churchLanguages.list(churchId).map((l) => l.code), ['en', 'es']);
    assert.equal((await inj(t.app, jar, 'POST', '/api/team/languages', { code: 'not a language' })).statusCode, 400);
    await t.app.close();
  });

  it('prepares the quick signals for the new language', async () => {
    const t = await freshApp({}, mockLive());
    const { jar, churchId } = await setup(t);
    const prepared: string[] = [];
    const original = t.ctx.signalService.prepare.bind(t.ctx.signalService);
    t.ctx.signalService.prepare = (id: string) => {
      prepared.push(id);
      return original(id);
    };
    await inj(t.app, jar, 'POST', '/api/team/languages', { code: 'es' });
    assert.deepEqual(prepared, [churchId]);
    await t.app.close();
  });
});
