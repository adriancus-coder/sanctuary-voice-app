import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { io, type Socket } from 'socket.io-client';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { listenerTicketParam, freshApp, type LiveOverrides, type TestApp } from '../test-support.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';
import { MockTextTranslator } from '../ai/text.ts';
import { MockVoiceSynth } from '../ai/voice.ts';
import type { ServerMessage } from '../live/realtime.ts';
import { SongTranslationStore } from '../bridge/song-store.ts';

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
const inj = (app: FastifyInstance, jar: Jar, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });
/** A call the worship app's server makes: no cookie, a bearer token. */
const wire = (app: FastifyInstance, method: 'GET' | 'POST', url: string, token: string | null, payload?: object) =>
  app.inject({ method, url, headers: token !== null ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload } : {}) });

interface Stand extends LiveOverrides {
  transport: MockTransport;
  clock: FakeClock;
  translator: MockTextTranslator;
  voice: MockVoiceSynth;
}
function stand(): Stand {
  const transport = new MockTransport();
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  return {
    transport,
    clock,
    translator: new MockTextTranslator(),
    voice: new MockVoiceSynth(),
    engineFactory: () => engine,
    transportFactory: () => transport,
    pumpScheduler: { start: () => () => undefined },
  };
}

const OWNER = { churchName: 'Betania', email: 'o@b.no', displayName: 'Noah', password: 'owner-password-1' };
async function setup(t: TestApp, languages: string[]): Promise<{ jar: Jar; slug: string; churchId: string }> {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: languages.map((code) => ({ code })) });
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return { jar, slug: church.slug, churchId: church.id };
}
async function port(t: TestApp): Promise<number> {
  if (!t.app.server.listening) await t.app.listen({ port: 0, host: '127.0.0.1' });
  return (t.app.server.address() as AddressInfo).port;
}
async function listener(t: TestApp, slug: string, lang: string, device: string): Promise<{ ws: WebSocket; received: ServerMessage[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${String(await port(t))}/api/live/ws?church=${slug}&role=listener&language=${lang}&device=${device}${listenerTicketParam(t.ctx, slug, device)}`);
  const received: ServerMessage[] = [];
  ws.on('message', (d) => received.push(JSON.parse((d as Buffer).toString('utf8')) as ServerMessage));
  await once(ws, 'open');
  await waitFor(() => received.some((m) => m.t === 'hello'));
  return { ws, received };
}
async function waitFor(p: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

interface Grant { ok: true; bridgeToken: string; svEventId: string; targetLanguages: string[]; expiresAt: number }
interface Got { event: string; payload: unknown }

/** Pairs like the worship app does and returns its tokens. */
async function pairAndConnect(t: TestApp, jar: Jar): Promise<{ pairingToken: string; grant: Grant }> {
  const code = (await inj(t.app, jar, 'POST', '/api/bridge/pair-code')).json<{ code: string }>().code;
  const pair = await wire(t.app, 'POST', '/api/bridge/pair', null, { code, churchName: 'Betania Worship' });
  assert.equal(pair.statusCode, 200);
  const pairingToken = pair.json<{ pairingToken: string }>().pairingToken;
  const events = (await wire(t.app, 'GET', '/api/bridge/events', pairingToken)).json<{ events: { svEventId: string }[] }>().events;
  const connect = await wire(t.app, 'POST', '/api/bridge/connect', pairingToken, { svEventId: events[0]?.svEventId, worshipEventName: 'Duminică' });
  assert.equal(connect.statusCode, 200);
  return { pairingToken, grant: connect.json<Grant>() };
}
/** The worship app's socket: Socket.IO, namespace /bridge, websocket only, token in the handshake. */
async function bridgeSocket(t: TestApp, token: string): Promise<{ socket: Socket; got: Got[] }> {
  const socket = io(`http://127.0.0.1:${String(await port(t))}/bridge`, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  const got: Got[] = [];
  socket.onAny((event: string, payload: unknown) => got.push({ event, payload }));
  return { socket, got };
}
const SHA = (n: number): string => String(n).repeat(64).slice(0, 64);

describe('worship bridge: pairing and the events list', () => {
  it('pairs once with a one-time code, lists the single service and connects', async () => {
    const t = await freshApp({}, stand());
    const { jar, churchId } = await setup(t, ['nb', 'en']);

    const made = await inj(t.app, jar, 'POST', '/api/bridge/pair-code');
    assert.equal(made.statusCode, 200);
    const code = made.json<{ code: string }>().code;
    assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6,8}$/);

    const pair = await wire(t.app, 'POST', '/api/bridge/pair', null, { code: code.toLowerCase(), churchName: 'Betania Worship' });
    assert.equal(pair.statusCode, 200);
    const paired = pair.json<{ ok: boolean; pairingToken: string; svOrgId: string; svOrgName: string; expiresAt: null }>();
    assert.deepEqual([paired.ok, paired.svOrgId, paired.svOrgName, paired.expiresAt], [true, churchId, 'Betania', null]);

    // The code works once.
    const again = await wire(t.app, 'POST', '/api/bridge/pair', null, { code, churchName: 'x' });
    assert.deepEqual([again.statusCode, again.json<{ error: string }>().error], [400, 'code_used']);
    const wrong = await wire(t.app, 'POST', '/api/bridge/pair', null, { code: 'ZZZZZZ', churchName: 'x' });
    assert.deepEqual([wrong.statusCode, wrong.json()], [404, { ok: false, error: 'invalid_code' }]);

    // Before the service starts the church's one event is planned; live once it runs.
    const planned = (await wire(t.app, 'GET', '/api/bridge/events', paired.pairingToken)).json<{ events: { svEventId: string; name: string; status: string; targetLanguages: string[]; startsAt: number }[] }>();
    assert.equal(planned.events.length, 1);
    assert.deepEqual([planned.events[0]?.svEventId, planned.events[0]?.name, planned.events[0]?.status, planned.events[0]?.targetLanguages], [churchId, 'Betania', 'planned', ['nb', 'en']]);
    assert.equal(typeof planned.events[0]?.startsAt, 'number');
    await inj(t.app, jar, 'POST', '/api/live/start');
    const live = (await wire(t.app, 'GET', '/api/bridge/events', paired.pairingToken)).json<{ events: { status: string }[] }>();
    assert.equal(live.events[0]?.status, 'live');

    const unknown = await wire(t.app, 'POST', '/api/bridge/connect', paired.pairingToken, { svEventId: 'something-else', worshipEventName: 'x' });
    assert.deepEqual([unknown.statusCode, unknown.json<{ error: string }>().error], [404, 'unknown_event']);
    const connect = await wire(t.app, 'POST', '/api/bridge/connect', paired.pairingToken, { svEventId: churchId, worshipEventName: 'Duminică' });
    const grant = connect.json<Grant>();
    assert.deepEqual([grant.ok, grant.svEventId, grant.targetLanguages], [true, churchId, ['nb', 'en']]);
    assert.ok(grant.bridgeToken.length >= 32);
    assert.ok(grant.expiresAt > Date.now());

    const status = await wire(t.app, 'GET', '/api/bridge/status', grant.bridgeToken);
    assert.deepEqual([status.statusCode, status.json<{ connected: boolean }>().connected], [200, true]);

    // The team sees the pairing and the connection; tokens are never shown.
    const team = await inj(t.app, jar, 'GET', '/api/team/bridge');
    const view = team.json<{ pairings: { worshipName: string }[]; connections: { eventName: string; online: boolean }[]; online: boolean }>();
    assert.deepEqual(view.pairings.map((p) => p.worshipName), ['Betania Worship']);
    assert.deepEqual(view.connections.map((c) => [c.eventName, c.online]), [['Duminică', false]]);
    assert.ok(!team.body.includes(grant.bridgeToken) && !team.body.includes(paired.pairingToken));

    // Unpaired from the worship side: the pairing token stops, the open event connection stays.
    assert.equal((await wire(t.app, 'POST', '/api/bridge/unpair', paired.pairingToken)).statusCode, 200);
    const after = await wire(t.app, 'GET', '/api/bridge/events', paired.pairingToken);
    assert.deepEqual([after.statusCode, after.json()], [401, { ok: false, error: 'unpaired' }]);
    assert.equal((await wire(t.app, 'GET', '/api/bridge/status', grant.bridgeToken)).statusCode, 200);

    assert.equal((await wire(t.app, 'POST', '/api/bridge/revoke', grant.bridgeToken, { bridgeToken: grant.bridgeToken })).statusCode, 200);
    assert.equal((await wire(t.app, 'GET', '/api/bridge/status', grant.bridgeToken)).statusCode, 401);
    await t.app.close();
  });

  it('connects one event with a typed code, and only an owner can make a pairing code', async () => {
    const t = await freshApp({}, stand());
    const { jar, churchId } = await setup(t, ['en']);
    assert.equal((await inj(t.app, makeJar(), 'POST', '/api/bridge/pair-code')).statusCode, 401);

    const code = (await inj(t.app, jar, 'POST', '/api/team/bridge/connect-code')).json<{ code: string }>().code;
    // A connection code does not pair, and the other way round.
    assert.equal((await wire(t.app, 'POST', '/api/bridge/pair', null, { code, churchName: 'x' })).statusCode, 404);
    const exchange = await wire(t.app, 'POST', '/api/bridge/exchange', null, { code });
    assert.equal(exchange.statusCode, 200);
    assert.equal(exchange.json<Grant>().svEventId, churchId);
    assert.equal((await wire(t.app, 'POST', '/api/bridge/exchange', null, { code })).json<{ error: string }>().error, 'code_used');
    assert.equal((await wire(t.app, 'GET', '/api/bridge/events', 'not-a-token')).statusCode, 401);
    await t.app.close();
  });
});

describe('worship bridge: the /bridge socket', () => {
  it('refuses a socket without a valid token and greets a valid one with bridge.ready', async () => {
    const t = await freshApp({}, stand());
    const { jar, churchId } = await setup(t, ['nb', 'en']);
    const { grant } = await pairAndConnect(t, jar);

    const bad = await bridgeSocket(t, 'nope');
    const refused = await new Promise<Error>((resolve) => bad.socket.once('connect_error', resolve));
    assert.equal(refused.message, 'unauthorized');
    bad.socket.close();

    const good = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => good.got.some((g) => g.event === 'bridge.ready'));
    assert.deepEqual(good.got[0], { event: 'bridge.ready', payload: { svEventId: churchId, targetLanguages: ['nb', 'en'] } });
    assert.equal(t.ctx.bridge.isConnected(churchId), true);

    // A language change reaches the worship app at once.
    await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: [{ code: 'en' }, { code: 'ru' }] });
    await waitFor(() => good.got.filter((g) => g.event === 'bridge.ready').length === 2);
    assert.deepEqual((good.got.at(-1)?.payload as { targetLanguages: string[] }).targetLanguages, ['en', 'ru']);

    // Disconnected by the team: the socket closes and the token is dead.
    const view = (await inj(t.app, jar, 'GET', '/api/team/bridge')).json<{ connections: { id: string; online: boolean }[] }>();
    const [open] = view.connections;
    assert.ok(open?.online);
    await inj(t.app, jar, 'POST', '/api/team/bridge/disconnect', { connectionId: open.id });
    await waitFor(() => !good.socket.connected);
    assert.equal(t.ctx.bridge.isConnected(churchId), false);
    assert.equal((await wire(t.app, 'GET', '/api/bridge/status', grant.bridgeToken)).statusCode, 401);

    // Our own websocket route still works next to Socket.IO.
    const phone = await listener(t, t.ctx.churches.list()[0]?.slug ?? '', 'en', 'ABCD');
    phone.ws.close();
    await t.app.close();
  });

  it('shows the song to listeners in their language, reads it once, and sends the section to the worship app', async () => {
    const s = stand();
    const t = await freshApp({}, s);
    const { jar, slug, churchId } = await setup(t, ['ro', 'nb', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const { grant } = await pairAndConnect(t, jar);
    const en = await listener(t, slug, 'en', 'AAAA');
    const ro = await listener(t, slug, 'ro', 'BBBB');
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));

    const verse = { hash: SHA(1), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare\nCând privesc eu lumea' };
    const chorus = { hash: SHA(2), title: 'Ce mare ești Tu', label: 'Refren', text: 'Atunci Îți cânt\nMântuitorul meu' };
    worship.socket.emit('setlist.sections', [verse, chorus]);
    await waitFor(() => t.ctx.songs.status(churchId).translated === 2);
    // The whole song is one request, into the one language someone listens to (nb has nobody yet).
    const songCalls = () => s.translator.itemCalls;
    assert.equal(songCalls().length, 1);
    assert.deepEqual(songCalls()[0]?.targets, ['en']);
    assert.equal(s.translator.calls.length, 0);

    worship.socket.emit('song.current', { ...verse, lang: 'ro', nextLabel: 'Refren', nextHash: chorus.hash });
    await waitFor(() => en.received.some((m) => m.t === 'song' && m.audioUrl !== null));
    const song = en.received.findLast((m) => m.t === 'song');
    assert.ok(song?.t === 'song');
    assert.equal(song.title, '[en] Ce mare ești Tu');
    assert.equal(song.section, '[en] Strofa 1');
    assert.equal(song.text, `[en] ${verse.text}`);
    assert.equal(song.nextLabel, '[en] Refren');
    assert.equal(song.nextLine, '[en] Atunci Îți cânt');
    assert.equal(song.audioUrl, `/api/churches/${slug}/songs/${verse.hash}/en`);
    assert.equal(song.translated, true);

    // The voice was prepared and can be fetched by the phone.
    const wav = await t.app.inject({ method: 'GET', url: song.audioUrl });
    assert.equal(wav.statusCode, 200);
    assert.equal(wav.headers['content-type'], 'audio/wav');
    assert.equal(wav.rawPayload.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal((await t.app.inject({ method: 'GET', url: `/api/churches/${slug}/songs/${SHA(9)}/en` })).statusCode, 404);

    // Nothing for the language the song is sung in.
    assert.equal(ro.received.some((m) => m.t === 'song'), false);
    assert.equal(t.ctx.songs.wav(churchId, verse.hash, 'ro'), undefined);

    // The worship app's translation screens get the translated section, once, in the languages it was translated into.
    await waitFor(() => worship.got.some((g) => g.event === 'translation.final'));
    const finals = () => worship.got.filter((g) => g.event === 'translation.final').map((g) => g.payload as { id: string; translations: Record<string, string> });
    assert.deepEqual(finals()[0]?.translations, { en: `[en] ${verse.text}` });
    worship.socket.emit('song.current', { ...verse, lang: 'ro', nextLabel: 'Refren', nextHash: chorus.hash });

    // The next section: cached, so no new translation call.
    worship.socket.emit('song.current', { ...chorus, lang: 'ro' });
    await waitFor(() => finals().length === 2);
    assert.equal(finals()[1]?.translations['en'], `[en] ${chorus.text}`);
    assert.equal(songCalls().length, 1);

    // Someone who opens the page in Norwegian in the middle of the song: the section as sung at once,
    // then in Norwegian (one small request), then the rest of the song.
    const late = await listener(t, slug, 'nb', 'CCCC');
    await waitFor(() => late.received.some((m) => m.t === 'song' && m.translated && m.text === `[nb] ${chorus.text}`));
    assert.deepEqual(songCalls()[1]?.targets, ['nb']);
    await waitFor(() => songCalls().length === 3);
    assert.equal(t.ctx.songs.status(churchId).translated, 2);

    worship.socket.emit('song.clear');
    await waitFor(() => en.received.some((m) => m.t === 'song-clear'));
    assert.equal(t.ctx.songs.status(churchId).current, null);

    // When the worship app leaves, its setlist goes; the translations stay with the church, for the next time.
    worship.socket.close();
    await waitFor(() => !t.ctx.bridge.isConnected(churchId));
    assert.equal(t.ctx.songs.status(churchId).sections, 0);
    assert.ok(new SongTranslationStore(t.ctx.db).count(churchId) > 0);
    for (const c of [en, ro, late]) c.ws.close();
    await t.app.close();
  });

  it('sends the live speech translation as partial and final text, and counts as a consumer of every language', async () => {
    const s = stand();
    const t = await freshApp({}, s);
    const { jar, churchId } = await setup(t, ['nb', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const { grant } = await pairAndConnect(t, jar);
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));

    // No listener anywhere: the worship app alone keeps both languages translating.
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.length === 2);

    s.transport.pushMic(new Int16Array(1600).fill(4000));
    await s.clock.advance(200);
    await waitFor(() => worship.got.some((g) => g.event === 'translation.final'));
    const finals = worship.got.filter((g) => g.event === 'translation.final').map((g) => g.payload as { id: string; translations: Record<string, string> });
    const languages = new Set(finals.flatMap((f) => Object.keys(f.translations)));
    assert.deepEqual([...languages].sort(), ['en', 'nb']);
    // Ids are per language, so one language's line never overwrites another's.
    assert.equal(new Set(finals.map((f) => f.id)).size, finals.length);
    assert.ok(finals.every((f) => typeof f.id === 'string' && Object.values(f.translations).every((text) => text.length > 0)));

    // Text switched off by the team: the worship app stops being a consumer.
    const off = await inj(t.app, jar, 'PATCH', '/api/team/bridge', { sendText: false });
    assert.equal(off.statusCode, 200);
    await waitFor(() => t.ctx.live.snapshot(churchId).languages.length === 0);
    const before = worship.got.length;
    s.transport.pushMic(new Int16Array(1600).fill(4000));
    await s.clock.advance(200);
    assert.equal(worship.got.length, before);

    worship.socket.close();
    await t.app.close();
  });

  it('pauses the speech translation while a song is on screen, lets the operator override it, and resumes after the song', async () => {
    const s = stand();
    const t = await freshApp({}, { ...s, songResumeAfterMs: 50 });
    const { jar, churchId } = await setup(t, ['ro', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const { grant } = await pairAndConnect(t, jar);
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));
    const pause = () => t.ctx.live.snapshot(churchId).songPause;
    assert.deepEqual(pause(), { song: false, paused: false });
    assert.equal((await inj(t.app, jar, 'GET', '/api/team/bridge')).json<{ pauseAtSongs: boolean }>().pauseAtSongs, true);

    const verse = { hash: SHA(3), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare' };
    worship.socket.emit('song.current', { ...verse, lang: 'ro' });
    await waitFor(() => pause().paused);
    assert.deepEqual(pause(), { song: true, paused: true });

    // "Reia acum": the lyrics stayed on screen while the pastor speaks.
    const resumed = await inj(t.app, jar, 'POST', '/api/live/song-pause', { paused: false });
    assert.deepEqual(resumed.json<{ songPause: unknown }>().songPause, { song: true, paused: false });
    assert.deepEqual(pause(), { song: true, paused: false });
    assert.deepEqual((await inj(t.app, jar, 'POST', '/api/live/song-pause', { paused: true })).json<{ songPause: unknown }>().songPause, { song: true, paused: true });

    // Cleared: still paused for the short wait, then the speech is translated again.
    worship.socket.emit('song.clear');
    await waitFor(() => !pause().song);
    assert.deepEqual(pause(), { song: false, paused: false });

    // Turned off by the team: a song no longer pauses by itself.
    const off = await inj(t.app, jar, 'PATCH', '/api/team/bridge', { pauseAtSongs: false });
    assert.equal(off.json<{ pauseAtSongs: boolean }>().pauseAtSongs, false);
    worship.socket.emit('song.current', { ...verse, lang: 'ro' });
    await waitFor(() => pause().song);
    assert.equal(pause().paused, false);
    assert.equal((await inj(t.app, jar, 'PATCH', '/api/team/bridge', { pauseAtSongs: 'yes' })).statusCode, 400);

    worship.socket.close();
    await t.app.close();
  });

  it('the original sound at songs: off by default, in the room only while a song is on, out within a second of its end', async () => {
    const s = stand();
    const t = await freshApp({}, { ...s, songResumeAfterMs: 50 });
    const { jar, slug, churchId } = await setup(t, ['ro', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const phone = await listener(t, slug, 'en', 'CCCC');
    const { grant } = await pairAndConnect(t, jar);
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));
    const sent = () => t.ctx.live.snapshot(churchId).songOriginal;
    const told = () => phone.received.filter((m): m is Extract<ServerMessage, { t: 'state' }> => m.t === 'state').at(-1)?.service.songOriginal;
    const frame = Int16Array.from([1, 2, 3]);

    // Off by default: a song sends nothing but its lyrics and voice.
    assert.equal((await inj(t.app, jar, 'GET', '/api/team/bridge')).json<{ songOriginal: boolean }>().songOriginal, false);
    const publicInfo = async (): Promise<boolean | undefined> => (await t.app.inject({ method: 'GET', url: `/api/churches/${slug}` })).json<{ songOriginal?: boolean }>().songOriginal;
    assert.equal(await publicInfo(), false);
    const verse = { hash: SHA(5), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare' };
    worship.socket.emit('song.current', { ...verse, lang: 'ro' });
    await waitFor(() => phone.received.some((m) => m.t === 'song'));
    assert.equal(s.transport.original.opened, 0);
    assert.equal(sent(), false);

    // Allowed mid-song: the original joins the song on screen, and the phones are told.
    const on = await inj(t.app, jar, 'PATCH', '/api/team/bridge', { songOriginal: true });
    assert.equal(on.json<{ songOriginal: boolean }>().songOriginal, true);
    assert.equal(await publicInfo(), true);
    await waitFor(() => told() === true);
    assert.equal(s.transport.original.open, true);
    assert.equal(sent(), true);
    s.transport.pushMic(frame);
    assert.equal(s.transport.original.frames, 1);

    // The song ends: out of the room at once, well within a second.
    const clearedAt = Date.now();
    worship.socket.emit('song.clear');
    await waitFor(() => !s.transport.original.open && told() === false);
    assert.ok(Date.now() - clearedAt < 1000, 'stopped within a second');
    assert.equal(sent(), false);
    s.transport.pushMic(frame);
    assert.equal(s.transport.original.frames, 1, 'nothing relayed between songs');

    // Every section of a song keeps the one track; the next song opens it again.
    worship.socket.emit('song.current', { ...verse, lang: 'ro' });
    await waitFor(() => sent());
    worship.socket.emit('song.current', { ...verse, hash: SHA(6), label: 'Refren', text: 'Cât de mare ești', lang: 'ro' });
    await waitFor(() => phone.received.filter((m) => m.t === 'song').length >= 3);
    assert.equal(s.transport.original.opened, 2);

    // Stopped and started mid-song: it comes back with the service.
    await inj(t.app, jar, 'POST', '/api/live/stop');
    assert.equal(s.transport.original.open, false);
    await inj(t.app, jar, 'POST', '/api/live/start');
    await waitFor(() => sent());
    assert.equal(s.transport.original.open, true);

    // Turned off mid-song: out at once.
    await inj(t.app, jar, 'PATCH', '/api/team/bridge', { songOriginal: false });
    await waitFor(() => !sent());
    assert.equal(s.transport.original.open, false);

    // On again, then the worship app leaves: no song, no original.
    await inj(t.app, jar, 'PATCH', '/api/team/bridge', { songOriginal: true });
    await waitFor(() => sent());
    worship.socket.close();
    await waitFor(() => !sent());
    assert.equal(s.transport.original.open, false);
    assert.equal((await inj(t.app, jar, 'PATCH', '/api/team/bridge', { songOriginal: 'yes' })).statusCode, 400);

    phone.ws.close();
    await t.app.close();
  });

  it('the original sound at songs: a microphone that does not send breaks nothing', async () => {
    const s = stand();
    s.transport.failOriginal = 'no room';
    const t = await freshApp({}, s);
    const { jar, slug, churchId } = await setup(t, ['ro', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    await inj(t.app, jar, 'PATCH', '/api/team/bridge', { songOriginal: true });
    const phone = await listener(t, slug, 'en', 'DDDD');
    const { grant } = await pairAndConnect(t, jar);
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));
    worship.socket.emit('song.current', { hash: SHA(7), title: 'Cântare', label: 'Strofa 1', text: 'Laudă', lang: 'ro' });
    // The lyrics and their voice still arrive; the original is simply not in the room.
    await waitFor(() => phone.received.some((m) => m.t === 'song' && m.audioUrl !== null));
    assert.equal(t.ctx.live.snapshot(churchId).songOriginal, false);
    // It is tried again with the next section once the room is back.
    s.transport.failOriginal = null;
    worship.socket.emit('song.current', { hash: SHA(8), title: 'Cântare', label: 'Refren', text: 'Aleluia', lang: 'ro' });
    await waitFor(() => t.ctx.live.snapshot(churchId).songOriginal);
    worship.socket.close();
    phone.ws.close();
    await t.app.close();
  });

  it('while the daily quota is spent: no pause, the lyrics as sung, and the team and worship app are told until when', async () => {
    const s = stand();
    const t = await freshApp({}, { ...s, songResumeAfterMs: 50 });
    const { jar, slug, churchId } = await setup(t, ['ro', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const { grant } = await pairAndConnect(t, jar);
    const en = await listener(t, slug, 'en', 'AAAA');
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));
    const until = Date.now() + 3 * 3_600_000;
    t.ctx.textQuota.close(until);

    const verse = { hash: SHA(4), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare' };
    worship.socket.emit('song.current', { ...verse, lang: 'ro' });
    await waitFor(() => en.received.some((m) => m.t === 'song'));
    const song = en.received.find((m) => m.t === 'song');
    assert.ok(song?.t === 'song');
    assert.equal(song.translated, false);
    assert.equal(song.text, verse.text);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(t.ctx.live.snapshot(churchId).songPause, { song: false, paused: false }, 'the speech is not paused for a song nobody can read');
    assert.equal(s.translator.itemCalls.length, 0);

    const view = (await inj(t.app, jar, 'GET', '/api/team/bridge')).json<{ quotaSpentUntil: string | null }>();
    assert.equal(view.quotaSpentUntil, new Date(until).toISOString());
    const status = (await wire(t.app, 'GET', '/api/bridge/status', grant.bridgeToken)).json<{ songTranslation: { available: boolean; quotaSpentUntil: number | null } }>();
    assert.deepEqual(status.songTranslation, { available: false, quotaSpentUntil: until });
    const usage = (await inj(t.app, jar, 'GET', '/api/team/usage')).json<{ textRequests: number; quotaSpentUntil: string | null }>();
    assert.equal(usage.quotaSpentUntil, new Date(until).toISOString());

    worship.socket.close();
    en.ws.close();
    await t.app.close();
  });

  it('a section that cannot be translated lifts the pause an earlier, translated section had set', async () => {
    const s = stand();
    const t = await freshApp({}, { ...s, songResumeAfterMs: 50 });
    const { jar, slug, churchId } = await setup(t, ['ro', 'en']);
    await inj(t.app, jar, 'POST', '/api/live/start');
    const { grant } = await pairAndConnect(t, jar);
    const en = await listener(t, slug, 'en', 'AAAA');
    const worship = await bridgeSocket(t, grant.bridgeToken);
    await waitFor(() => worship.got.some((g) => g.event === 'bridge.ready'));

    worship.socket.emit('song.current', { hash: SHA(5), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare', lang: 'ro' });
    await waitFor(() => t.ctx.live.snapshot(churchId).songPause.paused);

    t.ctx.textQuota.close(Date.now() + 3_600_000);
    worship.socket.emit('song.current', { hash: SHA(6), title: 'Isus e Domn', label: 'Strofa 1', text: 'Isus e Domn peste toate', lang: 'ro' });
    await waitFor(() => en.received.some((m) => m.t === 'song' && !m.translated));
    await waitFor(() => !t.ctx.live.snapshot(churchId).songPause.paused);

    worship.socket.close();
    en.ws.close();
    await t.app.close();
  });
});

describe('NEXT-PROGRAM: the coming programs from the worship app', () => {
  const soon = (hours: number, name: string) => {
    const startsAt = Date.now() + hours * 3_600_000;
    const iso = new Date(startsAt).toISOString();
    return { name, date: iso.slice(0, 10), time: iso.slice(11, 16), startsAt, timeZone: 'UTC' };
  };
  const shown = async (t: TestApp, slug: string) => (await t.app.inject({ method: 'GET', url: `/api/churches/${slug}` })).json<{ programs: { name: string }[] }>().programs;

  it('are public on the participant page, name and time only, the soonest first, and end with the pairing', async () => {
    const t = await freshApp({}, stand());
    const { jar, slug } = await setup(t, ['nb']);
    assert.deepEqual(await shown(t, slug), []);
    const { pairingToken } = await pairAndConnect(t, jar);
    const send = (programs: object[], token: string | null = pairingToken) => wire(t.app, 'POST', '/api/bridge/programs', token, { programs });
    assert.equal((await send([{ ...soon(48, 'Rugăciune'), notes: 'secret' }, soon(24, 'Serviciu'), soon(-3, 'Trecut')])).statusCode, 200);
    const list = await shown(t, slug);
    assert.deepEqual(list.map((p) => p.name), ['Serviciu', 'Rugăciune']);
    assert.deepEqual(Object.keys(list[1] ?? {}).sort(), ['date', 'name', 'startsAt', 'time', 'timeZone']);

    assert.equal((await send([soon(1, 'X')], 'wrong')).statusCode, 401);
    assert.equal((await send([{ ...soon(1, 'X'), timeZone: 'Mars/Base' }])).statusCode, 400);
    assert.equal((await send([{ ...soon(1, 'X'), date: 'tomorrow' }])).statusCode, 400);
    assert.equal((await shown(t, slug)).length, 2, 'a refused list changes nothing');

    await wire(t.app, 'POST', '/api/bridge/unpair', pairingToken, {});
    assert.deepEqual(await shown(t, slug), []);
    await t.app.close();
  });
});
