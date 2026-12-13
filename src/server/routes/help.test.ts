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
import { MockTextTranslator } from '../ai/text.ts';
import { MockHelpTriage } from '../ai/help-triage.ts';
import type { HelpThreadView } from '../live/help-desk.ts';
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
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });


function live(extra: Pick<LiveOverrides, 'translator' | 'helpTriage'> = {}): LiveOverrides {
  const transport = new MockTransport();
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, voice: null, ...extra };
}
const OWNER = { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' };
async function setup(t: TestApp, languages: string[]): Promise<{ jar: ReturnType<typeof makeJar>; slug: string; churchId: string }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: languages.map((code) => ({ code })) });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return { jar, slug: church.slug, churchId: church.id };
}
async function listener(t: TestApp, slug: string, lang: string, device: string): Promise<{ ws: WebSocket; received: ServerMessage[] }> {
  if (!t.app.server.listening) await t.app.listen({ port: 0, host: '127.0.0.1' });
  const port = (t.app.server.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=${lang}&device=${device}${listenerTicketParam(t.ctx, slug, device)}`);
  const received: ServerMessage[] = [];
  ws.on('message', (d) => received.push(JSON.parse((d as Buffer).toString('utf8')) as ServerMessage));
  await once(ws, 'open');
  await waitFor(() => received.some((m) => m.t === 'hello'));
  return { ws, received };
}
async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const send = (ws: WebSocket, message: object): void => {
  ws.send(JSON.stringify(message));
};

describe('listener help: the guide, the AI sorting and the conversation with the team', () => {
  it('sorts a description with the AI, and says when it cannot', async () => {
    const triage = new MockHelpTriage();
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), helpTriage: triage }));
    const { slug } = await setup(t, ['es']);
    const phone = await listener(t, slug, 'es', 'HELP1');
    send(phone.ws, { t: 'triage', text: 'total silence here' });
    await waitFor(() => phone.received.some((m) => m.t === 'triage'));
    assert.deepEqual(phone.received.find((m) => m.t === 'triage'), { t: 'triage', issue: 'noSound' });
    triage.fail = true;
    send(phone.ws, { t: 'triage', text: 'something' });
    await waitFor(() => phone.received.filter((m) => m.t === 'triage').length === 2);
    assert.deepEqual(phone.received.filter((m) => m.t === 'triage')[1], { t: 'triage', issue: null });
    // Three per phone in ten minutes: the fourth is not sent to the AI.
    triage.fail = false;
    send(phone.ws, { t: 'triage', text: 'late' });
    send(phone.ws, { t: 'triage', text: 'late' });
    await waitFor(() => phone.received.filter((m) => m.t === 'triage').length === 4);
    assert.equal(triage.calls.length, 3);
    phone.ws.close();
    await t.app.close();
  });

  it('answers without the AI when no engine key is set', async () => {
    const t = await freshApp({}, live({ translator: null, helpTriage: null }));
    const { slug } = await setup(t, ['es']);
    const phone = await listener(t, slug, 'es', 'HELP2');
    send(phone.ws, { t: 'triage', text: 'no oigo' });
    await waitFor(() => phone.received.some((m) => m.t === 'triage'));
    assert.deepEqual(phone.received.find((m) => m.t === 'triage'), { t: 'triage', issue: null });
    phone.ws.close();
    await t.app.close();
  });

  it('brings the guide’s findings and the listener’s words to the team, translated, and the reply back', async () => {
    const translator = new MockTextTranslator();
    const t = await freshApp({}, live({ translator, helpTriage: new MockHelpTriage() }));
    const { jar, slug } = await setup(t, ['es']);
    const phone = await listener(t, slug, 'es', 'HELP3');
    send(phone.ws, { t: 'help', issue: 'noSound', tried: ['startSound', 'volume', 'reconnect'], solved: false, escalated: true });
    send(phone.ws, { t: 'chat', id: 'm1abc', text: 'Sigo sin oír nada' });
    await waitFor(() => phone.received.some((m) => m.t === 'chat-ack'));
    assert.deepEqual(phone.received.find((m) => m.t === 'chat-ack'), { t: 'chat-ack', id: 'm1abc', ok: true });

    // Too soon after the last one: refused, and the phone is told why.
    send(phone.ws, { t: 'chat', id: 'm2abc', text: 'Hola?' });
    await waitFor(() => phone.received.filter((m) => m.t === 'chat-ack').length === 2);
    assert.deepEqual(phone.received.filter((m) => m.t === 'chat-ack')[1], { t: 'chat-ack', id: 'm2abc', ok: false, reason: 'slow' });

    const list = await inj(t.app, jar, 'GET', '/api/live/listeners');
    const row = list.json<{ listeners: ListenerInfo[] }>().listeners.find((l) => l.deviceCode === 'HELP3');
    assert.deepEqual(row?.help?.tried, ['startSound', 'reconnect']);
    assert.equal(row.help.escalated, true);
    assert.equal(row.help.messages, 1);

    const detail = await inj(t.app, jar, 'GET', '/api/live/listeners/HELP3?lang=ro');
    const help = detail.json<{ help: HelpThreadView }>().help;
    assert.equal(help.issue, 'noSound');
    assert.equal(help.messages[0]?.text, '[ro] Sigo sin oír nada');
    assert.equal(help.messages[0].original, 'Sigo sin oír nada');

    const reply = await inj(t.app, jar, 'POST', '/api/live/message', { deviceCode: 'HELP3', text: 'Apasă pe Pornește' });
    assert.equal(reply.statusCode, 200);
    await waitFor(() => phone.received.some((m) => m.t === 'message'));
    assert.deepEqual(phone.received.find((m) => m.t === 'message'), { t: 'message', text: '[es] Apasă pe Pornește', preset: null });
    const after = (await inj(t.app, jar, 'GET', '/api/live/listeners/HELP3?lang=ro')).json<{ help: HelpThreadView }>().help;
    assert.deepEqual(
      after.messages.map((m) => [m.from, m.text]),
      [
        ['listener', '[ro] Sigo sin oír nada'],
        ['team', 'Apasă pe Pornește'],
      ],
    );

    // An unknown team language falls back to English; stopping the service drops the conversation.
    const en = (await inj(t.app, jar, 'GET', '/api/live/listeners/HELP3?lang=xx')).json<{ help: HelpThreadView }>().help;
    assert.equal(en.messages[0]?.text, '[en] Sigo sin oír nada');
    await inj(t.app, jar, 'POST', '/api/live/start');
    await inj(t.app, jar, 'POST', '/api/live/stop');
    const gone = await inj(t.app, jar, 'GET', '/api/live/listeners/HELP3?lang=ro');
    assert.equal(gone.json<{ help: HelpThreadView | null }>().help, null);
    phone.ws.close();
    await t.app.close();
  });

  it('ignores help messages that are malformed or too long', async () => {
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), helpTriage: new MockHelpTriage() }));
    const { slug, churchId } = await setup(t, ['es']);
    const phone = await listener(t, slug, 'es', 'HELP4');
    send(phone.ws, { t: 'chat', id: 'x', text: 'short id' });
    send(phone.ws, { t: 'chat', id: 'okid1', text: 'y'.repeat(501) });
    send(phone.ws, { t: 'help', issue: 'hack', tried: [], solved: null, escalated: false });
    send(phone.ws, { t: 'ping', c: 1 });
    await waitFor(() => phone.received.some((m) => m.t === 'pong'));
    assert.equal(phone.received.filter((m) => m.t === 'chat-ack').length, 0);
    assert.equal(t.ctx.help.summary(churchId, 'HELP4'), null);
    phone.ws.close();
    await t.app.close();
  });
});
