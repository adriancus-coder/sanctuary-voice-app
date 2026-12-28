/**
 * LIVE-STATUS: the status card's words and colours: every row's states, the
 * timeline (newest first, in plain Romanian) and what "Copiază" copies.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TEAM_CATALOGS } from '../../../src/i18n/team-catalog.ts';
import {
  copyText,
  demoRow,
  linkRow,
  listenersRow,
  micRow,
  reasonText,
  senderFigures,
  songsRow,
  streamRow,
  silenceRow, usageRow, eventText,
  timeline,
  timelineLine,
  worst,
  type LinkInput,
  type LiveEventView,
  type MicInput,
  type StreamDiagnostics,
  type Tr,
} from './live-status.ts';
import type { ListenerInfo } from '../listener/realtime.ts';

/** The team app's `t`, over the Romanian catalog. */
function tr(lang: 'ro' | 'en' | 'nb' = 'ro'): Tr {
  const strings = TEAM_CATALOGS[lang];
  return (key, params = {}) => {
    const template = strings[key];
    assert.ok(template !== undefined, `missing string ${key}`);
    return template.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? ''));
  };
}
const ro = tr('ro');
const UTC = 'UTC';

const mic = (over: Partial<MicInput> = {}): MicInput => ({ permission: 'granted', sending: 'sending', retrying: false, hasSignal: true, muted: false, level: 0.42, device: 'Behringer UMC22', sendsHere: true, ...over });

describe('LIVE-STATUS microphone row', () => {
  it('green while sending with sound; amber while silent or connecting; red when muted, blocked or not sending', () => {
    assert.deepEqual([micRow(mic(), ro).tone, micRow(mic(), ro).summary], ['ok', 'trimite, sunetul ajunge']);
    assert.deepEqual(micRow(mic(), ro).details, ['Dispozitiv: Behringer UMC22', 'Nivel: 42 %']);
    assert.equal(micRow(mic({ hasSignal: false }), ro).tone, 'warn');
    assert.equal(micRow(mic({ sending: 'connecting' }), ro).tone, 'warn');
    assert.deepEqual([micRow(mic({ muted: true }), ro).tone, micRow(mic({ muted: true }), ro).summary], ['bad', 'oprit (mut) de calculator']);
    assert.equal(micRow(mic({ permission: 'blocked' }), ro).tone, 'bad');
    assert.equal(micRow(mic({ permission: 'none' }), ro).tone, 'bad');
    assert.deepEqual([micRow(mic({ sending: 'failed', retrying: true }), ro).tone, micRow(mic({ sending: 'failed', retrying: true }), ro).summary], ['bad', 'nu trimite, reîncearcă singur']);
    assert.equal(micRow(mic({ device: null }), ro).details[0], 'Niciun microfon ales');
    // Another tab or device sends: grey, said in words.
    assert.deepEqual([micRow(mic({ sendsHere: false }), ro).tone, micRow(mic({ sendsHere: false }), ro).summary], ['idle', 'trimis din alt tab sau dispozitiv']);
  });
});

describe('LIVE-STATUS LiveKit row', () => {
  const link = (over: Partial<LinkInput> = {}): LinkInput => ({ quality: 'excellent', rttMs: 42.4, lossPct: 0.25, upKbps: 51.6, reconnects: 2, inRoom: true, ...over });
  it('quality in words and colour, with the WebRTC figures and reconnects', () => {
    assert.deepEqual([linkRow(link(), ro).tone, linkRow(link(), ro).summary], ['ok', 'excelentă']);
    assert.deepEqual(linkRow(link(), ro).details, ['Dus-întors: 42 ms', 'Pachete pierdute: 0.3 %', 'Trimitere: 52 kbit/s', 'Reconectări: 2']);
    assert.equal(linkRow(link({ quality: 'good' }), ro).tone, 'ok');
    assert.deepEqual([linkRow(link({ quality: 'poor' }), ro).tone, linkRow(link({ quality: 'poor' }), ro).summary], ['warn', 'slabă']);
    assert.deepEqual([linkRow(link({ quality: 'lost' }), ro).tone, linkRow(link({ quality: 'lost' }), ro).summary], ['bad', 'pierdută']);
    assert.equal(linkRow(link({ quality: 'unknown' }), ro).tone, 'idle');
    assert.equal(linkRow(link({ inRoom: false }), ro).tone, 'idle');
    assert.equal(linkRow(link({ rttMs: null, lossPct: null, upKbps: null }), ro).details[0], 'Dus-întors: – ms');
  });

  it('bitrate and loss from two readings of the sender stats', () => {
    const a = { at: 0, bytesSent: 0, packetsSent: 0, packetsLost: 0, roundTripTime: 0.03 };
    assert.deepEqual(senderFigures(null, a), { rttMs: 30, lossPct: null, upKbps: null });
    const b = { at: 2000, bytesSent: 16_000, packetsSent: 98, packetsLost: 2, roundTripTime: 0.05 };
    assert.deepEqual(senderFigures(a, b), { rttMs: 50, lossPct: 2, upKbps: 64 });
  });
});

describe('LIVE-STATUS translation rows', () => {
  const stream = (over: Partial<StreamDiagnostics> = {}): StreamDiagnostics => ({ key: 'en', language: 'en', voice: null, consumers: 3, state: 'running', problem: null, latencyMs: 2400, lastOutputAgoMs: 1200, lagMs: 0, reconnects: 0, muted: false, ...over });
  it('every state, in words and colour, with the plain reason on error', () => {
    const running = streamRow(stream(), ro);
    assert.deepEqual([running.label, running.tone, running.summary], ['EN', 'ok', 'merge']);
    assert.deepEqual(running.details, ['Întârziere: 2.4 s de la vorbire la traducere', 'Ultima traducere: acum 1.2 s', 'Voce: vocea vorbitorului', 'Ascultă: 3']);
    assert.deepEqual([streamRow(stream({ state: 'starting' }), ro).tone, streamRow(stream({ state: 'starting' }), ro).summary], ['warn', 'pornește']);
    const reconnecting = streamRow(stream({ state: 'reconnecting', problem: { code: '1011', detail: 'closed by server (1011 Internal error)', atMs: 0 } }), ro);
    assert.deepEqual([reconnecting.tone, reconnecting.summary], ['warn', 'se reconectează · Google a închis sesiunea (1011): Internal error']);
    const key = streamRow(stream({ state: 'error', problem: { code: 'invalid_key', detail: null, atMs: 0 } }), ro);
    assert.deepEqual([key.tone, key.summary], ['bad', 'eroare · cheia API Google nu este validă']);
    assert.equal(streamRow(stream({ state: 'error', problem: { code: 'quota', detail: null, atMs: 0 } }), ro).summary, 'eroare · cota Google s-a terminat');
    const capped = streamRow(stream({ state: 'stopped', problem: { code: 'capped', detail: null, atMs: 0 } }), ro);
    assert.deepEqual([capped.tone, capped.summary], ['idle', 'oprită · așteaptă loc: prea multe fluxuri deodată']);
  });

  it('amber when people listen and nothing was translated for over a minute; a voice stream is named', () => {
    const quiet = streamRow(stream({ lastOutputAgoMs: 95_000 }), ro);
    assert.deepEqual([quiet.tone, quiet.summary], ['warn', 'merge · nimic tradus de 95 s']);
    assert.equal(streamRow(stream({ lastOutputAgoMs: 95_000, muted: true }), ro).tone, 'ok');
    assert.equal(streamRow(stream({ voice: 'Charon' }), ro).label, 'EN');
    assert.ok(streamRow(stream({ voice: 'Charon' }), ro).details.includes('Voce: voce de bărbat'));
    assert.equal(streamRow(stream({ latencyMs: null, lastOutputAgoMs: null }), ro).details[1], 'Nimic tradus încă');
  });

  it('reason codes in plain words', () => {
    assert.equal(reasonText('1008', ro), 'Google a închis sesiunea (1008)');
    assert.equal(reasonText('timeout', ro), 'Google nu a răspuns la timp');
    assert.equal(reasonText('network', ro), 'conexiunea la Google a căzut');
    assert.equal(reasonText('permission', ro), 'Google refuză accesul (permisiune sau plată)');
    assert.equal(reasonText('weird', ro), 'eroare (weird)');
    assert.equal(reasonText(null, ro), 'eroare necunoscută');
    assert.equal(reasonText('credits', ro), 'creditul Google (Gemini) s-a terminat: încarcă-l în AI Studio');
  });

  it('LIVE-ERROR-REASON a code that explains nothing is followed by the original message', () => {
    const failed = (code: string, detail: string | null) => streamRow(stream({ state: 'error', problem: { code, detail, atMs: 0 } }), ro).summary;
    assert.equal(failed('1007', 'Live connection closed before setup completed (code 1007): Request contains an invalid argument.'), 'eroare · Google a închis sesiunea (1007): Request contains an invalid argument.');
    assert.equal(failed('unknown', 'something odd'), 'eroare · eroare necunoscută: something odd');
    assert.equal(failed('1011', 'closed by server (1011 no reason)'), 'eroare · Google a închis sesiunea (1011)');
    assert.equal(failed('credits', 'Your prepayment credits are depleted.'), 'eroare · creditul Google (Gemini) s-a terminat: încarcă-l în AI Studio');
    assert.equal(failed('unknown', null), 'eroare · eroare necunoscută');
  });
});

describe('LIVE-STATUS listeners, songs, demo', () => {
  const person = (language: string, weak = false, role: ListenerInfo['role'] = 'listener'): ListenerInfo =>
    ({ connId: Math.random().toString(36), deviceCode: 'X', role, language, name: null, connectedAtMs: 0, problem: false, diag: null, delivery: null, tone: null, health: { status: 'listening', weak, audioOk: true, lowBandwidth: false, device: null, app: null, headphones: null, heldForHeadphones: false } });
  it('listeners: total, per language, poor connections (line-outs not counted)', () => {
    const row = listenersRow([person('en'), person('en', true), person('de'), person('en', false, 'line-out')], ro);
    assert.deepEqual([row.tone, row.summary], ['warn', '3 în total · 1 cu conexiune slabă']);
    assert.deepEqual(row.details, ['EN: 2', 'DE: 1']);
    assert.equal(listenersRow([person('en'), person('en'), person('en'), person('en'), person('de', true)], ro).tone, 'ok');
    assert.deepEqual([listenersRow([], ro).tone, listenersRow([], ro).summary], ['idle', '0 în total']);
  });

  it('songs: offline, none, ready, from the cache, held back by the quota; the original sound on or off', () => {
    const songs = (current: { title: string; label: string; state?: 'ready' | 'cache' | 'waiting' | 'quota' | 'none' } | null, online = true, songOriginal = false) => ({ online, current, songOriginal, quotaSpentUntil: null });
    assert.deepEqual([songsRow(songs(null, false), false, ro).tone, songsRow(songs(null, false), false, ro).summary], ['idle', 'aplicația de worship nu e conectată']);
    assert.equal(songsRow(songs(null), false, ro).summary, 'nicio cântare pe ecran');
    const ready = songsRow(songs({ title: 'Ce mare ești Tu', label: 'Strofa 1', state: 'ready' }), false, ro);
    assert.deepEqual([ready.tone, ready.summary, ready.details], ['ok', 'Ce mare ești Tu · Strofa 1: traducerea e gata', ['Sunetul original la cântări: oprit']]);
    assert.equal(songsRow(songs({ title: 'A', label: '', state: 'cache' }), false, ro).summary, 'A: traducerea e gata, din cache');
    const quota = songsRow(songs({ title: 'A', label: 'Refren', state: 'quota' }), false, ro);
    assert.deepEqual([quota.tone, quota.summary], ['bad', 'A · Refren: oprită: cota zilnică s-a terminat']);
    assert.equal(songsRow(songs({ title: 'A', label: 'R', state: 'waiting' }), false, ro).tone, 'warn');
    assert.deepEqual(songsRow(songs({ title: 'A', label: 'R', state: 'ready' }, true, true), true, ro).details, ['Sunetul original la cântări: pornit, se aude acum']);
  });

  it('demo: minutes today against the limit, amber near it, red at it', () => {
    assert.equal(demoRow(null, ro), null);
    assert.deepEqual(demoRow({ limitMinutes: 60, usedMinutes: 12, limitReached: false, ended: false }, ro), { tone: 'ok', summary: '12 din 60 minute folosite azi', details: [] });
    assert.equal(demoRow({ limitMinutes: 60, usedMinutes: 56, limitReached: false, ended: false }, ro)?.tone, 'warn');
    assert.equal(demoRow({ limitMinutes: 60, usedMinutes: 60, limitReached: true, ended: false }, ro)?.tone, 'bad');
    assert.equal(demoRow({ limitMinutes: null, usedMinutes: 7, limitReached: false, ended: false }, ro)?.summary, '7 minute azi, fără limită');
  });

  it('the worst tone wins the card', () => {
    assert.equal(worst(['ok', 'warn', 'idle']), 'warn');
    assert.equal(worst(['ok', 'bad', 'warn']), 'bad');
    assert.equal(worst(['idle']), 'idle');
    assert.equal(worst(['ok', 'idle']), 'ok');
  });
});

describe('LIVE-STATUS timeline', () => {
  const at = (h: number, m: number, s: number) => Date.UTC(2026, 11, 18, h, m, s);
  const ev = (id: number, atMs: number, kind: string, over: Partial<LiveEventView> = {}): LiveEventView => ({ id, atMs, lang: null, kind, code: null, detail: null, ms: null, ...over });

  it('one line per event, in plain Romanian, as in the brief', () => {
    assert.equal(timelineLine(ev(1, at(10, 31, 2), 'engine_reconnect', { lang: 'en', code: '1011', ms: 2000 }), ro, UTC), '10:31:02 EN: Google a închis sesiunea (1011), reconectat în 2 s');
    assert.equal(timelineLine(ev(2, at(10, 30, 0), 'service_start'), ro, UTC), '10:30:00 Traducerea a pornit');
    assert.equal(timelineLine(ev(3, at(10, 30, 1), 'engine_drop', { lang: 'de', code: 'quota' }), ro, UTC), '10:30:01 DE: cota Google s-a terminat');
    assert.equal(timelineLine(ev(4, at(11, 0, 0), 'service_stop', { code: 'demo' }), ro, UTC), '11:00:00 Traducerea s-a oprit (limita demo)');
    assert.equal(timelineLine(ev(5, at(11, 0, 0), 'engine_start_failed', { lang: 'en_Charon', code: 'invalid_key' }), ro, UTC), '11:00:00 EN/Charon: Nu a pornit: cheia API Google nu este validă; reîncearcă');
    assert.equal(timelineLine(ev(6, at(11, 0, 0), 'op_reconnected', { ms: 1800 }), ro, UTC), '11:00:00 Calculatorul operatorului s-a reconectat în 1.8 s');
    assert.equal(timelineLine(ev(7, at(11, 0, 0), 'op_quality', { code: 'poor' }), ro, UTC), '11:00:00 Conexiunea operatorului este slabă');
    assert.equal(timelineLine(ev(8, at(11, 0, 0), 'song_translated', { code: 'en,nb' }), ro, UTC), '11:00:00 Versuri traduse (EN, NB)');
    assert.equal(timelineLine(ev(9, at(11, 0, 0), 'mic_joined', { code: 'standby' }), ro, UTC), '11:00:00 A sosit un al doilea microfon, păstrat de rezervă');
    assert.equal(timelineLine(ev(10, at(11, 0, 0), 'demo_limit', { code: 'limit' }), ro, UTC), '11:00:00 Limita zilnică a demo-ului e atinsă: traducerea s-a oprit');
  });

  it('every server event kind has words in ro, en and nb', async () => {
    const { LIVE_EVENT_KINDS } = await import('../../../src/server/live/event-log.ts');
    for (const lang of ['ro', 'en', 'nb'] as const) {
      for (const kind of LIVE_EVENT_KINDS) {
        const line = timelineLine(ev(1, at(9, 0, 0), kind, { code: kind === 'op_quality' ? 'poor' : kind === 'song_translated' ? 'en' : '1011', ms: 1000 }), tr(lang), UTC);
        assert.ok(!line.includes(kind), `${lang}: ${kind} has no words: ${line}`);
      }
    }
  });

  it('newest first, at most 30, and "Copiază" copies a heading then the lines', () => {
    const events = Array.from({ length: 40 }, (_, i) => ev(i + 1, at(10, 0, 0) + i * 1000, 'engine_open', { lang: 'en' }));
    // Delivered out of order: still newest first.
    const lines = timeline([...events].reverse().sort(() => 0), ro, 30, UTC);
    assert.equal(lines.length, 30);
    assert.equal(lines[0], '10:00:39 EN: Sesiunea Google a pornit');
    assert.equal(lines[29], '10:00:10 EN: Sesiunea Google a pornit');
    // Same moment: the later id first.
    assert.deepEqual(timeline([ev(1, at(10, 0, 0), 'service_start'), ev(2, at(10, 0, 0), 'lang_start', { lang: 'en' })], ro, 30, UTC), ['10:00:00 EN: Pornește (cineva ascultă)', '10:00:00 Traducerea a pornit']);
    const text = copyText('Maranata Stavanger: evenimente live, 18.12.2026', lines.slice(0, 2));
    assert.equal(text, 'Maranata Stavanger: evenimente live, 18.12.2026\n10:00:39 EN: Sesiunea Google a pornit\n10:00:38 EN: Sesiunea Google a pornit');
  });
});

describe('SILENCE-GENTLE row and timeline', () => {
  it('says the mode and whether the gate is open right now', () => {
    assert.equal(silenceRow({ mode: 'light', open: true }, ro)?.summary, 'Ușor · poarta deschisă, sunetul se trimite');
    const closed = silenceRow({ mode: 'normal', open: false }, ro);
    assert.equal(closed?.summary, 'Normal · poarta închisă, așteptăm vocea');
    assert.equal(closed.tone, 'idle', 'saving is no fault');
    assert.equal(silenceRow({ mode: 'off', open: true }, ro)?.summary, 'Oprit · sunetul se trimite mereu');
    assert.equal(silenceRow({ mode: 'light', open: null }, ro)?.summary, 'Ușor', 'stopped: no gate');
    assert.equal(silenceRow(undefined, ro), null, 'an older server');
  });

  it('tells each gate change in the timeline', () => {
    const gate = { id: 1, atMs: 0, lang: null, kind: 'silence_gate' };
    assert.equal(eventText({ ...gate, code: 'closed', ms: 10_000, detail: 'quiet=10s buffer=3000ms' }, ro), '10 s de liniște: sunetul nu se mai trimite, se păstrează ultimele 3 s');
    assert.equal(eventText({ ...gate, code: 'open', ms: 42_400, detail: 'quiet=42s buffer=3000ms' }, ro), 'Sunetul se trimite din nou după 42 s de liniște, întâi cele 3 s păstrate, în ritm normal');
  });
});

describe('GEMINI-SAVE usage row', () => {
  const usage = { today: { minutes: 42, cost: null }, month: { minutes: 900, cost: null }, languages: [{ language: 'en', today: 42, month: 900 }], pricePerMinute: null, warning: null };
  it('says the minutes, the estimate when there is a price, and turns amber above the limit', () => {
    assert.deepEqual(usageRow(usage, 'ro', ro), {
      tone: 'ok',
      summary: 'azi 42 min',
      details: ['Luna aceasta: 900 min', 'EN: azi 42 min, luna aceasta 900 min', 'Nu e pus un preț pe minut (Setări → Consum), deci nu apare un cost estimat.'],
    });
    const warned = usageRow({ ...usage, today: { minutes: 42, cost: 1.55 }, pricePerMinute: 0.037, warning: { minutes: 1000, percent: 90, reached: true } }, 'ro', ro);
    assert.equal(warned?.tone, 'warn');
    assert.equal(warned.summary, 'azi 42 min · ≈ 1,55 USD · 90 % din cele 1000 minute pe lună');
    assert.equal(usageRow(undefined, 'ro', ro), null, 'an older server');
  });
});
