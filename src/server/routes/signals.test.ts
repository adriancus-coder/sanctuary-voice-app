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
import { MockVoiceSynth } from '../ai/voice.ts';
import type { ServerMessage } from '../live/realtime.ts';
import type { SignalStatus } from '../live/signal-service.ts';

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

function live(extra: Pick<LiveOverrides, 'translator' | 'voice'> = {}): LiveOverrides {
  const transport = new MockTransport();
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, ...extra };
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
const signalsOf = (res: LightMyRequestResponse) => res.json<{ signals: SignalStatus[]; canTranslate: boolean; canVoice: boolean }>();

describe('quick signals: prepared in advance', () => {
  it('translates what the built-in list lacks and voices every language', async () => {
    const translator = new MockTextTranslator();
    const voice = new MockVoiceSynth();
    const t = await freshApp({}, live({ translator, voice }));
    const { jar, slug } = await setup(t, ['nb', 'uk']);

    const prepared = signalsOf(await inj(t.app, jar, 'POST', '/api/live/signals/prepare'));
    assert.equal(prepared.canTranslate, true);
    const stand = prepared.signals.find((s) => s.id === 'stand');
    assert.ok(stand);
    assert.deepEqual(
      stand.languages.map((l) => [l.code, l.text, l.translated, l.voiced]),
      [
        ['nb', 'Vi reiser oss', true, true],
        ['uk', '[uk] We stand', true, true],
      ],
    );
    // Only the language the built-in list lacks was sent to the translator, from English.
    assert.ok(translator.calls.every((c) => c.targets.length === 1 && c.targets[0] === 'uk' && c.source === 'en'));
    assert.equal(translator.calls.length, 5);
    assert.equal(voice.spoken.length, 10);

    // Preparing again does no new work.
    await inj(t.app, jar, 'POST', '/api/live/signals/prepare');
    assert.equal(translator.calls.length, 5);
    assert.equal(voice.spoken.length, 10);

    // A tap delivers the prepared text and the address of its voice cue.
    const { ws, received } = await listener(t, slug, 'uk', 'UK01');
    await inj(t.app, jar, 'POST', '/api/live/signals/stand');
    await waitFor(() => received.some((m) => m.t === 'signal'));
    const signal = received.find((m) => m.t === 'signal');
    assert.ok(signal);
    assert.equal(signal.text, '[uk] We stand');
    assert.ok(signal.audioUrl);
    const cue = await t.app.inject({ method: 'GET', url: signal.audioUrl });
    assert.equal(cue.statusCode, 200);
    assert.equal(cue.headers['content-type'], 'audio/wav');
    assert.equal(cue.rawPayload.toString('latin1', 0, 4), 'RIFF');

    ws.close();
    await t.app.close();
  });

  it('falls back to English, never Romanian, and stays silent without providers', async () => {
    const t = await freshApp({}, live({ translator: null, voice: null }));
    const { jar, slug } = await setup(t, ['uk']);
    const { ws, received } = await listener(t, slug, 'uk', 'UK02');
    await inj(t.app, jar, 'POST', '/api/live/signals/pray');
    await waitFor(() => received.some((m) => m.t === 'signal'));
    const signal = received.find((m) => m.t === 'signal');
    assert.ok(signal);
    assert.equal(signal.text, 'Let us pray');
    assert.equal(signal.audioUrl, null);
    const status = signalsOf(await inj(t.app, jar, 'GET', '/api/live/signals'));
    assert.equal(status.canTranslate, false);
    assert.equal(status.signals[0]?.languages[0]?.translated, false);
    ws.close();
    await t.app.close();
  });

  it('lets the owner set the church’s own list, prepared from its text', async () => {
    const translator = new MockTextTranslator();
    const t = await freshApp({}, live({ translator, voice: new MockVoiceSynth() }));
    const { jar, churchId } = await setup(t, ['nb', 'ro']);
    const put = await inj(t.app, jar, 'PUT', '/api/live/signals', { signals: [{ id: 'kids', translations: { ro: 'Copiii merg la școala duminicală' } }] });
    assert.equal(put.statusCode, 200);
    await t.ctx.signalService.prepare(churchId);
    const status = signalsOf(await inj(t.app, jar, 'GET', '/api/live/signals'));
    assert.deepEqual(
      status.signals.map((s) => s.id),
      ['kids'],
    );
    assert.deepEqual(
      status.signals[0]?.languages.map((l) => [l.code, l.text, l.voiced]),
      [
        ['nb', '[nb] Copiii merg la școala duminicală', true],
        ['ro', 'Copiii merg la școala duminicală', true],
      ],
    );
    // The cues of the replaced default list are gone.
    assert.ok(t.ctx.signalCues.list(churchId).every((c) => c.signalId === 'kids'));
    await t.app.close();
  });
});

describe('typed messages', () => {
  it('“Alt mesaj” reaches each listener in their language, translated on the spot', async () => {
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), voice: null }));
    const { jar, slug } = await setup(t, ['nb', 'ru']);
    const nb = await listener(t, slug, 'nb', 'NB01');
    const ru = await listener(t, slug, 'ru', 'RU01');

    const res = await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Mutați mașina' });
    assert.equal(res.statusCode, 200);
    const { id } = res.json<{ id: string }>();
    await waitFor(() => nb.received.some((m) => m.t === 'signal') && ru.received.some((m) => m.t === 'signal'));
    assert.equal(nb.received.find((m) => m.t === 'signal')?.text, '[nb] Mutați mașina');
    assert.equal(ru.received.find((m) => m.t === 'signal')?.text, '[ru] Mutați mașina');

    // “Anulează” withdraws it.
    await inj(t.app, jar, 'POST', `/api/live/signals/${id}/cancel`);
    await waitFor(() => nb.received.some((m) => m.t === 'signal-cancel' && m.id === id));

    nb.ws.close();
    ru.ws.close();
    await t.app.close();
  });

  it('“Alt mesaj” is also said aloud in each language, after its banner', async () => {
    const voice = new MockVoiceSynth();
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), voice }));
    const { jar, slug } = await setup(t, ['nb', 'ru']);
    const nb = await listener(t, slug, 'nb', 'NB09');
    const ru = await listener(t, slug, 'ru', 'RU09');

    const res = await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Mutați mașina' });
    assert.equal(res.statusCode, 200);
    const { id } = res.json<{ id: string }>();
    await t.ctx.signalService.typedVoiceSettled();
    await waitFor(() => nb.received.some((m) => m.t === 'signal-audio') && ru.received.some((m) => m.t === 'signal-audio'));
    assert.deepEqual(voice.spoken.filter((x) => x.includes('Mutați')).sort(), ['[nb] Mutați mașina', '[ru] Mutați mașina']);

    // The banner comes first, then its voice, for the same message.
    const kinds = nb.received.filter((m) => m.t === 'signal' || m.t === 'signal-audio').map((m) => m.t);
    assert.deepEqual(kinds, ['signal', 'signal-audio']);
    const said = nb.received.find((m) => m.t === 'signal-audio');
    assert.ok(said?.t === 'signal-audio');
    assert.equal(said.id, id);

    // The phone can fetch it, but only for its own church.
    const wav = await t.app.inject({ method: 'GET', url: said.audioUrl });
    assert.equal(wav.statusCode, 200);
    assert.equal(wav.headers['content-type'], 'audio/wav');
    assert.equal(wav.rawPayload.toString('latin1', 0, 4), 'RIFF');
    const wrong = await t.app.inject({ method: 'GET', url: `/api/churches/nope/said/${id}/nb` });
    assert.equal(wrong.statusCode, 404);

    nb.ws.close();
    ru.ws.close();
    await t.app.close();
  });

  it('still shows a typed message when its voice fails', async () => {
    const voice = new MockVoiceSynth();
    voice.fail = true;
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), voice }));
    const { jar, slug } = await setup(t, ['nb']);
    const nb = await listener(t, slug, 'nb', 'NB10');
    const res = await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Mutați mașina' });
    assert.equal(res.statusCode, 200);
    await t.ctx.signalService.typedVoiceSettled();
    await waitFor(() => nb.received.some((m) => m.t === 'signal'));
    assert.equal(nb.received.filter((m) => m.t === 'signal-audio').length, 0);
    nb.ws.close();
    await t.app.close();
  });

  it('refuses a typed message when it cannot be translated, rather than sending the wrong language', async () => {
    const t = await freshApp({}, live({ translator: null, voice: null }));
    const { jar, slug } = await setup(t, ['ru']);
    const ru = await listener(t, slug, 'ru', 'RU02');
    const all = await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Mutați mașina' });
    assert.equal(all.statusCode, 503);
    assert.equal(all.json<{ error: { code: string } }>().error.code, 'translator_unavailable');
    const one = await inj(t.app, jar, 'POST', '/api/live/message', { deviceCode: 'RU02', text: 'Mă auzi?' });
    assert.equal(one.statusCode, 503);
    assert.equal(ru.received.filter((m) => m.t === 'signal' || m.t === 'message').length, 0);

    // A built-in message needs no translator: the phone words it itself.
    const preset = await inj(t.app, jar, 'POST', '/api/live/message', { deviceCode: 'RU02', preset: 'start-audio' });
    assert.equal(preset.statusCode, 200);
    await waitFor(() => ru.received.some((m) => m.t === 'message'));
    assert.deepEqual(ru.received.find((m) => m.t === 'message'), { t: 'message', text: null, preset: 'start-audio' });

    ru.ws.close();
    await t.app.close();
  });

  it('sends one listener a typed message in their language', async () => {
    const t = await freshApp({}, live({ translator: new MockTextTranslator(), voice: null }));
    const { jar, slug } = await setup(t, ['nb', 'ru']);
    const nb = await listener(t, slug, 'nb', 'NB03');
    const ru = await listener(t, slug, 'ru', 'RU03');
    const res = await inj(t.app, jar, 'POST', '/api/live/message', { deviceCode: 'RU03', text: 'Mă auzi?' });
    assert.equal(res.statusCode, 200);
    await waitFor(() => ru.received.some((m) => m.t === 'message'));
    assert.deepEqual(ru.received.find((m) => m.t === 'message'), { t: 'message', text: '[ru] Mă auzi?', preset: null });
    assert.equal(nb.received.filter((m) => m.t === 'message').length, 0);

    const gone = await inj(t.app, jar, 'POST', '/api/live/message', { deviceCode: 'ZZ99', text: 'x' });
    assert.equal(gone.statusCode, 404);
    nb.ws.close();
    ru.ws.close();
    await t.app.close();
  });
});
