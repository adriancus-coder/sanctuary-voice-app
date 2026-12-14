import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, listenerTicketParam, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import { MockTextTranslator } from '../ai/text.ts';
import { SongService } from '../bridge/songs.ts';
import { RealtimeHub } from '../live/realtime.ts';
import { createLogger } from '../logger.ts';
import { STARTER_GLOSSARY } from '../glossary/starter.ts';
import type { GlossaryEntry } from '../glossary/glossary.ts';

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
const inj = (app: FastifyInstance, jar: Jar, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

const OWNER = { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' };
const SPIRIT = { forms: { ro: 'Duhul Sfânt', en: 'the Holy Spirit', nb: 'Den Hellige Ånd' } };

function mocks(translator: MockTextTranslator | null = null) {
  const engine = new MockEngine({ clock: new FakeClock(), delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  return { engine, live: { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined }, translator, voice: null } };
}

async function setup(t: TestApp, languages: string[]): Promise<{ jar: Jar; slug: string; churchId: string }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, languages.map((code) => ({ code })));
  return { jar, slug: church.slug, churchId: church.id };
}

async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('glossary routes', () => {
  it('lets the team list, add, edit and delete terms, and needs a sign-in', async () => {
    const { live } = mocks();
    const t = await freshApp({}, live);
    const { jar } = await setup(t, ['en', 'nb']);
    assert.equal((await inj(t.app, makeJar(), 'GET', '/api/team/glossary')).statusCode, 401);

    const empty = (await inj(t.app, jar, 'GET', '/api/team/glossary')).json<{ entries: GlossaryEntry[]; languages: { code: string; name: string }[]; starterMissing: number }>();
    assert.deepEqual(empty.entries, []);
    assert.deepEqual(empty.languages.map((l) => l.code), ['ro', 'en', 'nb'], 'the spoken language first, then the event languages');
    assert.equal(empty.starterMissing, STARTER_GLOSSARY.length);
    // A church whose speakers use Norwegian and English gets those columns first.
    t.ctx.churchSettings.update(t.ctx.churches.list()[0]?.id ?? '', { speakerLanguages: ['nb', 'en'] });
    const spoken = (await inj(t.app, jar, 'GET', '/api/team/glossary')).json<{ languages: { code: string }[] }>();
    assert.deepEqual(spoken.languages.map((l) => l.code), ['nb', 'en']);

    const made = await inj(t.app, jar, 'POST', '/api/team/glossary', SPIRIT);
    assert.equal(made.statusCode, 201);
    const { entry } = made.json<{ entry: GlossaryEntry }>();
    const edited = await inj(t.app, jar, 'PUT', `/api/team/glossary/${entry.id}`, { forms: { ...SPIRIT.forms, en: 'the Spirit' }, note: 'our usage' });
    assert.equal(edited.json<{ entry: GlossaryEntry }>().entry.forms['en'], 'the Spirit');
    assert.equal((await inj(t.app, jar, 'POST', '/api/team/glossary', { forms: { ro: 'doar una' } })).statusCode, 400);

    assert.equal((await inj(t.app, jar, 'DELETE', `/api/team/glossary/${entry.id}`)).statusCode, 200);
    assert.equal((await inj(t.app, jar, 'DELETE', `/api/team/glossary/${entry.id}`)).statusCode, 404);
    await t.app.close();
  });

  it('adds the starter set on request, once', async () => {
    const { live } = mocks();
    const t = await freshApp({}, live);
    const { jar } = await setup(t, ['en']);
    const first = (await inj(t.app, jar, 'POST', '/api/team/glossary/starter')).json<{ added: number; entries: GlossaryEntry[]; starterMissing: number }>();
    assert.equal(first.added, STARTER_GLOSSARY.length);
    assert.equal(first.starterMissing, 0);
    const again = (await inj(t.app, jar, 'POST', '/api/team/glossary/starter')).json<{ added: number; entries: GlossaryEntry[] }>();
    assert.equal(again.added, 0);
    assert.equal(again.entries.length, STARTER_GLOSSARY.length);
    await t.app.close();
  });

  it('shows the team exactly what the live engine is given for a language', async () => {
    const { live } = mocks();
    const t = await freshApp({}, live);
    const { jar } = await setup(t, ['nb']);
    await inj(t.app, jar, 'POST', '/api/team/glossary', SPIRIT);
    const res = (await inj(t.app, jar, 'GET', '/api/team/glossary/live-instruction?language=nb')).json<{ instruction: string }>();
    assert.match(res.instruction, /Duhul Sfânt \/ the Holy Spirit → Den Hellige Ånd/);
    await t.app.close();
  });
});

describe('the glossary reaches every translation path', () => {
  it('live speech: each language session is opened with its own glossary instruction, and a restart picks up an edit', async () => {
    const { engine, live } = mocks();
    const t = await freshApp({}, live);
    const { jar, slug, churchId } = await setup(t, ['nb', 'en']);
    await inj(t.app, jar, 'POST', '/api/team/glossary', SPIRIT);
    await inj(t.app, jar, 'POST', '/api/live/start');
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live/ws?church=${slug}&role=listener&language=nb&device=GL01${listenerTicketParam(t.ctx, slug, 'GL01')}`);
    await once(ws, 'open');
    await waitFor(() => engine.opens.some((o) => o.target === 'nb'));
    const nb = engine.opens.find((o) => o.target === 'nb');
    assert.match(nb?.instructions ?? '', /Christian church service/);
    assert.match(nb?.instructions ?? '', /→ Den Hellige Ånd/);
    assert.doesNotMatch(nb?.instructions ?? '', /→ the Holy Spirit/, 'only the Norwegian forms for the Norwegian session');

    // An edit during the service: the running session keeps what it had; a restart ("Repară întârzierea") takes the new one.
    const entry = t.ctx.glossary.list(churchId)[0];
    assert.ok(entry);
    await inj(t.app, jar, 'PUT', `/api/team/glossary/${entry.id}`, { forms: { ro: 'Duhul Sfânt', nb: 'Ånden' } });
    assert.equal(await t.ctx.live.restartLanguage(churchId, 'nb'), true);
    await waitFor(() => engine.opens.filter((o) => o.target === 'nb').length === 2);
    assert.match(engine.opens.filter((o) => o.target === 'nb')[1]?.instructions ?? '', /Duhul Sfânt → Ånden/);

    ws.close();
    await t.app.close();
  });

  it('"Alt mesaj": the terms in the message go to the translator, others do not', async () => {
    const translator = new MockTextTranslator();
    const { live } = mocks(translator);
    const t = await freshApp({}, live);
    const { jar } = await setup(t, ['nb']);
    await inj(t.app, jar, 'POST', '/api/team/glossary', SPIRIT);
    await inj(t.app, jar, 'POST', '/api/team/glossary', { forms: { ro: 'Cina Domnului', nb: 'nattverden' } });
    const res = await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Rugăm pentru lucrarea Duhului Sfânt' });
    assert.equal(res.statusCode, 200);
    const call = translator.calls.at(-1);
    assert.deepEqual(call?.glossary, [{ forms: SPIRIT.forms }]);

    await inj(t.app, jar, 'POST', '/api/live/broadcast', { text: 'Mutați mașina' });
    assert.equal(translator.calls.at(-1)?.glossary, undefined, 'no terms, no glossary block');
    await t.app.close();
  });

  it('quick signals: a signal is translated with its terms, and again only when one of its terms changes', async () => {
    const translator = new MockTextTranslator();
    const { live } = mocks(translator);
    const t = await freshApp({}, live);
    // Ukrainian is not in the built-in signal list, so every signal is translated from its English text.
    const { churchId } = await setup(t, ['uk']);
    const pray = t.ctx.glossary.add(churchId, { forms: { en: 'pray', uk: 'помолімося' } });
    await t.ctx.signalService.prepare(churchId);
    const prayCall = translator.calls.find((c) => c.text === 'Let us pray');
    assert.deepEqual(prayCall?.glossary, [{ forms: { en: 'pray', uk: 'помолімося' } }]);
    assert.equal(translator.calls.find((c) => c.text === 'We stand')?.glossary, undefined);

    const before = translator.calls.length;
    await t.ctx.signalService.prepare(churchId);
    assert.equal(translator.calls.length, before, 'nothing retranslated while the glossary is unchanged');

    t.ctx.glossary.update(churchId, pray.id, { forms: { en: 'pray', uk: 'молімося' } });
    await t.ctx.signalService.prepare(churchId);
    assert.deepEqual(translator.calls.slice(before).map((c) => c.text), ['Let us pray'], 'only the signal that uses the term');
    await t.app.close();
  });

  it('songs: the terms in the lyrics and the title go with the song; section labels are not searched', async () => {
    const translator = new MockTextTranslator();
    const searched: string[] = [];
    const songs = new SongService({
      translator,
      voice: null,
      hub: new RealtimeHub(),
      log: createLogger({ level: 'silent' }),
      languagesOf: () => ['en'],
      slugOf: () => 'betania',
      likelySongLang: () => 'ro',
      glossaryFor: (_church, text) => {
        searched.push(text);
        return text.includes('Duh') ? [{ forms: SPIRIT.forms }] : [];
      },
    });
    await songs.setScreenLanguage('ch_1', 'en');
    await songs.learn('ch_1', [{ hash: 'h1', text: 'Vino, Duhule Sfânt', title: 'Duhul Sfânt', label: 'Refren' }]);
    await songs.setCurrent('ch_1', { hash: 'h1', text: 'Vino, Duhule Sfânt', title: 'Duhul Sfânt', label: 'Refren', lang: 'ro' });
    // One request for the whole song, with the term.
    assert.equal(translator.itemCalls.length, 1);
    assert.deepEqual(translator.itemCalls[0]?.glossary, [{ forms: SPIRIT.forms }]);
    assert.equal(searched.some((text) => text === 'Refren'), false);
  });
});
