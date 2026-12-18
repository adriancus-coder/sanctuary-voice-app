import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SongService, type IncomingSection } from './songs.ts';
import { SongTranslationStore } from './song-store.ts';
import { MockTextTranslator, type ItemsRequest } from '../ai/text.ts';
import { TextQuota } from '../ai/quota.ts';
import { MockVoiceSynth } from '../ai/voice.ts';
import { createLogger } from '../logger.ts';
import { openDatabase } from '../db/db.ts';
import { ChurchStore } from '../churches/churches.ts';
import type { RealtimeHub, ServerMessage } from '../live/realtime.ts';
import type { GlossaryHint } from '../glossary/glossary.ts';
import type { LiveEventInput } from '../live/event-log.ts';

/** A hub that keeps what each language was sent; `listening` says which languages have a listener. */
function fakeHub(listening: string[]): { hub: RealtimeHub; sent: { lang: string; message: ServerMessage }[] } {
  const sent: { lang: string; message: ServerMessage }[] = [];
  const hub = {
    toLanguage: (_church: string, lang: string, message: ServerMessage) => sent.push({ lang, message }),
    toChurch: () => undefined,
    consumers: () => listening.map((language, i) => ({ id: `c${String(i)}`, language, voice: null, role: 'listener' as const })),
  } as unknown as RealtimeHub;
  return { hub, sent };
}

/** Fails the first `failures` song requests (as a rate-limited or flaky model does); can leave one language out of a combined answer. */
class FlakyTranslator extends MockTextTranslator {
  failures: number;
  readonly leaveOut: string | null;
  constructor(failures: number, leaveOut: string | null = null) {
    super();
    this.failures = failures;
    this.leaveOut = leaveOut;
  }
  override async translateItems(request: ItemsRequest): Promise<Record<string, Record<string, string>>> {
    if (this.failures > 0) {
      this.failures--;
      this.itemCalls.push(request);
      throw new Error('503 UNAVAILABLE');
    }
    const out = await super.translateItems(request);
    if (this.leaveOut === null || request.targets.length < 2) return out;
    return Object.fromEntries(Object.entries(out).filter(([lang]) => lang !== this.leaveOut));
  }
}

/** A request that never answers (a stalled connection); `hang` picks which, until `released`. */
class StallingTranslator extends MockTextTranslator {
  readonly hang: (request: ItemsRequest) => boolean;
  released = false;
  constructor(hang: (request: ItemsRequest) => boolean) {
    super();
    this.hang = hang;
  }
  override translateItems(request: ItemsRequest): Promise<Record<string, Record<string, string>>> {
    if (!this.released && this.hang(request)) {
      this.itemCalls.push(request);
      return new Promise(() => undefined);
    }
    return super.translateItems(request);
  }
}

async function waitFor(p: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!p()) {
    if (Date.now() - start > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const verse = { hash: 'a'.repeat(64), title: 'Ce mare ești Tu', label: 'Strofa 1', text: 'O, Doamne mare\nCând privesc eu lumea', lang: 'ro' };

interface Rig {
  songs: SongService;
  sent: { lang: string; message: ServerMessage }[];
  lyricsFor: (lang: string) => ServerMessage[];
  listening: string[];
}
function service(translator: MockTextTranslator, options: { listening?: string[]; store?: SongTranslationStore; churchId?: string; quota?: TextQuota; glossary?: GlossaryHint[]; events?: LiveEventInput[] } = {}): Rig {
  const listening = options.listening ?? ['en', 'nb'];
  const { hub, sent } = fakeHub(listening);
  const songs = new SongService({
    translator,
    voice: new MockVoiceSynth(),
    hub,
    log: createLogger({ level: 'silent' }),
    languagesOf: () => ['ro', 'en', 'nb', 'ru'],
    slugOf: () => 'betania',
    retryDelaysMs: [10, 10, 10],
    translateDeadlineMs: 40,
    likelySongLang: () => 'ro',
    ...(options.store ? { store: options.store } : {}),
    ...(options.quota ? { quota: options.quota } : {}),
    ...(options.events ? { onEvent: (_c: string, e: LiveEventInput) => options.events?.push(e) } : {}),
    ...(options.glossary ? { glossaryFor: (_c: string, text: string) => (options.glossary ?? []).filter((g) => Object.values(g.forms).some((f) => text.includes(f))) } : {}),
  });
  const lyricsFor = (lang: string) => sent.filter((s) => s.lang === lang && s.message.t === 'song').map((s) => s.message);
  return { songs, sent, lyricsFor, listening };
}

function translatedText(m: ServerMessage | undefined): string | null {
  return m?.t === 'song' && m.translated ? m.text : null;
}

/** A setlist of `n` songs with three sections each (verse, chorus, verse 2), the chorus label shared. */
function setlist(n: number): IncomingSection[] {
  const out: IncomingSection[] = [];
  for (let s = 1; s <= n; s++) {
    for (const [i, label] of ['Strofa 1', 'Refren', 'Strofa 2'].entries()) {
      out.push({ hash: `${String(s)}-${String(i)}-`.padEnd(64, 'x'), title: `Cântarea ${String(s)}`, label, text: `Cântarea ${String(s)}, ${label}\nun vers` });
    }
  }
  return out;
}

function storeWithChurch(): { store: SongTranslationStore; churchId: string; deleteChurch: () => void } {
  const db = openDatabase(':memory:');
  const church = new ChurchStore(db).create({ name: 'Betania' });
  return { store: new SongTranslationStore(db), churchId: church.id, deleteChurch: () => db.prepare('DELETE FROM church WHERE id = ?').run(church.id) };
}

describe('SongService: the section being sung reaches the listeners', () => {
  it('still reaches them when the first translation request fails', async () => {
    const translator = new FlakyTranslator(1);
    const { songs, lyricsFor } = service(translator);
    const { translated } = await songs.setCurrent('ch', verse);
    assert.equal(translated, false);
    // Meanwhile they see it as sung, marked as not translated.
    const first = lyricsFor('en')[0];
    assert.ok(first?.t === 'song' && !first.translated);
    await waitFor(() => translatedText(lyricsFor('en').at(-1)) !== null && translatedText(lyricsFor('nb').at(-1)) !== null);
    assert.equal(translatedText(lyricsFor('en').at(-1)), `[en] ${verse.text}`);
    assert.equal(lyricsFor('ro').length, 0, 'nothing for the language it is sung in');
  });

  it('sends the other languages when the model leaves one out of a combined answer', async () => {
    const translator = new FlakyTranslator(0, 'nb');
    const { songs, lyricsFor } = service(translator);
    await songs.setCurrent('ch', verse);
    await waitFor(() => translatedText(lyricsFor('en').at(-1)) !== null && translatedText(lyricsFor('nb').at(-1)) !== null);
  });

  it('still reaches them when a translation request never answers', async () => {
    // The stalled request is for both languages at once; asked again one language at a time, the model answers.
    const translator = new StallingTranslator((r) => r.targets.length > 1);
    const { songs, lyricsFor } = service(translator);
    void songs.setCurrent('ch', verse);
    await waitFor(() => translatedText(lyricsFor('en').at(-1)) !== null && translatedText(lyricsFor('nb').at(-1)) !== null);
  });

  it('a stalled request does not outlive the worship app reconnecting', async () => {
    const translator = new StallingTranslator(() => true);
    const { songs, lyricsFor } = service(translator);
    void songs.setCurrent('ch', verse);
    await new Promise((r) => setTimeout(r, 5));
    songs.forget('ch');
    translator.released = true;
    void songs.setCurrent('ch', verse);
    await waitFor(() => translatedText(lyricsFor('en').at(-1)) !== null && translatedText(lyricsFor('nb').at(-1)) !== null, 400);
  });

  it('stops trying once the song has moved on', async () => {
    const translator = new FlakyTranslator(100);
    const { songs, sent } = service(translator);
    await songs.setCurrent('ch', verse);
    songs.clear('ch');
    const calls = translator.itemCalls.length;
    const shown = sent.length;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(translator.itemCalls.length, calls);
    assert.equal(sent.length, shown);
  });

  it('an untranslated section is shown as sung, and says so (the speech is then not paused)', async () => {
    const quota = new TextQuota();
    quota.close(Date.now() + 3_600_000);
    const translator = new MockTextTranslator();
    const { songs, lyricsFor } = service(translator, { quota });
    const { translated } = await songs.setCurrent('ch', { ...verse, nextLabel: 'Refren' });
    assert.equal(translated, false);
    assert.equal(translator.itemCalls.length, 0, 'nothing is asked while the daily quota is spent');
    const en = lyricsFor('en')[0];
    assert.ok(en?.t === 'song');
    assert.equal(en.translated, false);
    assert.equal(en.text, verse.text);
    assert.equal(en.section, 'Strofa 1');
    assert.equal(en.audioUrl, null);
    // A phone that joins now gets the same.
    const late = songs.currentFor('ch', 'nb');
    assert.ok(late?.t === 'song' && !late.translated);
    // No retry either while it is spent.
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(translator.itemCalls.length, 0);
  });
});

describe('SongService: fewer requests', () => {
  it('a whole song is one request: title, section names and sections, in every language heard', async () => {
    const translator = new MockTextTranslator();
    const { songs } = service(translator);
    await songs.learn('ch', setlist(1));
    assert.equal(translator.itemCalls.length, 1);
    const call = translator.itemCalls[0];
    assert.deepEqual(call?.targets, ['en', 'nb']);
    assert.equal(call.source, 'ro');
    assert.deepEqual(Object.values(call.items).sort(), ['Cântarea 1', 'Cântarea 1, Refren\nun vers', 'Cântarea 1, Strofa 1\nun vers', 'Cântarea 1, Strofa 2\nun vers', 'Refren', 'Strofa 1', 'Strofa 2'].sort());
    assert.equal(translator.calls.length, 0, 'no request per section, label or title');
    assert.equal(songs.status('ch').translated, 3);
  });

  it('translates only into the languages being listened to; a new language gets the section being sung first', async () => {
    const translator = new MockTextTranslator();
    const rig = service(translator, { listening: ['en'] });
    await rig.songs.learn('ch', setlist(2));
    assert.equal(translator.itemCalls.length, 2);
    assert.ok(translator.itemCalls.every((c) => c.targets.join() === 'en'), 'nb and ru have nobody listening');

    const [, , , , fifth, sixth] = setlist(2);
    assert.ok(fifth && sixth);
    const current = { ...fifth, lang: 'ro', nextHash: sixth.hash };
    await rig.songs.setCurrent('ch', current);
    await new Promise((r) => setTimeout(r, 20)); // its look ahead finds nothing to do
    assert.equal(translator.itemCalls.length, 2, 'already known');

    // Someone starts listening in Norwegian mid-song.
    rig.listening.push('nb');
    const heard = rig.songs.languageHeard('ch', 'nb');
    await waitFor(() => translatedText(rig.lyricsFor('nb').at(-1)) !== null);
    const first = translator.itemCalls[2];
    assert.deepEqual(first?.targets, ['nb']);
    assert.ok(Object.values(first.items).includes(current.text), 'the section being sung comes first, on its own');
    assert.ok(Object.keys(first.items).length <= 4);
    await heard;
    // Then the rest of that song, then the other song.
    const songOf = (i: number) => Object.values(translator.itemCalls[i]?.items ?? {}).find((text) => text.includes('\n'))?.split(',')[0];
    assert.equal(songOf(3), 'Cântarea 2');
    assert.equal(songOf(4), 'Cântarea 1');
    assert.equal(translator.itemCalls.length, 5);

    // The Norwegian listener leaves: a new setlist is translated into English only.
    rig.listening.splice(rig.listening.indexOf('nb'), 1);
    await rig.songs.learn('ch', setlist(3));
    assert.deepEqual(translator.itemCalls.at(-1)?.targets, ['en']);
  });

  it('the worship app screen language is translated into even with nobody listening in it', async () => {
    const translator = new MockTextTranslator();
    const rig = service(translator, { listening: [] });
    await rig.songs.learn('ch', setlist(1));
    assert.equal(translator.itemCalls.length, 0, 'nobody listening, no screen language: nothing to do');
    await rig.songs.setScreenLanguage('ch', 'ru');
    assert.deepEqual(translator.itemCalls.map((c) => c.targets.join()), ['ru']);
  });

  it('keeps translations on disk: the same setlist again, after a reconnect or next week, costs no request', async () => {
    const { store, churchId } = storeWithChurch();
    const first = new MockTextTranslator();
    const a = service(first, { store, listening: ['en', 'nb', 'ru'] });
    await a.songs.learn(churchId, setlist(6));
    assert.equal(first.itemCalls.length, 6, 'one request per song');
    a.songs.forget(churchId); // the worship app reconnects
    await a.songs.learn(churchId, setlist(6));
    assert.equal(first.itemCalls.length, 6);

    // Next week: a new server, the same database.
    const second = new MockTextTranslator();
    const b = service(second, { store, listening: ['en', 'nb', 'ru'] });
    await b.songs.learn(churchId, setlist(6));
    const [opening] = setlist(6);
    assert.ok(opening);
    await b.songs.setCurrent(churchId, { ...opening, lang: 'ro' });
    assert.equal(second.itemCalls.length, 0);
    assert.equal(translatedText(b.lyricsFor('ru')[0]), '[ru] Cântarea 1, Strofa 1\nun vers');
  });

  it('a glossary change makes only the entries it touches stale', async () => {
    const { store, churchId } = storeWithChurch();
    const term: GlossaryHint = { forms: { ro: 'Cântarea 2', en: 'Song Two' } };
    const t1 = new MockTextTranslator();
    await service(t1, { store, listening: ['en'], glossary: [] }).songs.learn(churchId, setlist(3));
    assert.equal(t1.itemCalls.length, 3);
    // A term that occurs only in the second song.
    const t2 = new MockTextTranslator();
    await service(t2, { store, listening: ['en'], glossary: [term] }).songs.learn(churchId, setlist(3));
    assert.equal(t2.itemCalls.length, 1);
    assert.ok(Object.values(t2.itemCalls[0]?.items ?? {}).every((text) => text.includes('Cântarea 2') || !text.startsWith('Cântarea')));
  });

  it('lyrics are deleted with the church', () => {
    const { store, churchId, deleteChurch } = storeWithChurch();
    store.put({ churchId, kind: 'section', text: 'x', source: 'ro', target: 'en', model: 'm', glossary: '' }, 'y');
    assert.equal(store.count(churchId), 1);
    deleteChurch();
    assert.equal(store.count(churchId), 0);
  });
});

describe('LIVE-STATUS: the song on screen, for the status card', () => {
  it('ready when translated now, from the cache when read from disk, held back by the quota; each logged once per song', async () => {
    const { store, churchId } = storeWithChurch();
    const events: LiveEventInput[] = [];
    const a = service(new MockTextTranslator(), { store, listening: ['en'], events });
    await a.songs.setCurrent(churchId, verse);
    assert.equal(a.songs.status(churchId).current?.state, 'ready');
    assert.deepEqual(
      events.map((e) => [e.kind, e.code]),
      [['song_translated', 'en']],
    );

    // Next service (a new server, the same database): the same song comes from the cache, logged once.
    const cachedEvents: LiveEventInput[] = [];
    const b = service(new MockTextTranslator(), { store, listening: ['en'], events: cachedEvents });
    await b.songs.setCurrent(churchId, verse);
    await b.songs.setCurrent(churchId, verse);
    assert.equal(b.songs.status(churchId).current?.state, 'cache');
    assert.deepEqual(
      cachedEvents.map((e) => e.kind),
      ['song_cached'],
    );

    // The daily quota spent: a new song is held back.
    const quota = new TextQuota();
    quota.close(Date.now() + 60_000);
    const quotaEvents: LiveEventInput[] = [];
    const c = service(new MockTextTranslator(), { listening: ['en'], quota, events: quotaEvents });
    await c.songs.setCurrent('ch_q', { ...verse, hash: 'b'.repeat(64), title: 'Alt cântec' });
    assert.equal(c.songs.status('ch_q').current?.state, 'quota');
    assert.ok(quotaEvents.some((e) => e.kind === 'song_quota' && e.code === 'quota'));
  });

  it('a failed translation is logged with its reason', async () => {
    const events: LiveEventInput[] = [];
    const rig = service(new FlakyTranslator(9), { listening: ['en'], events });
    await rig.songs.setCurrent('ch_f', verse);
    assert.equal(rig.songs.status('ch_f').current?.state, 'waiting');
    assert.ok(events.some((e) => e.kind === 'song_failed'));
  });
});
