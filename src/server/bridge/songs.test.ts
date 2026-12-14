import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SongService } from './songs.ts';
import { MockTextTranslator, type TranslateRequest } from '../ai/text.ts';
import { MockVoiceSynth } from '../ai/voice.ts';
import { createLogger } from '../logger.ts';
import type { RealtimeHub, ServerMessage } from '../live/realtime.ts';

/** A hub that keeps what each language was sent; one phone listening on each language. */
function fakeHub(): { hub: RealtimeHub; sent: { lang: string; message: ServerMessage }[] } {
  const sent: { lang: string; message: ServerMessage }[] = [];
  const hub = {
    toLanguage: (_church: string, lang: string, message: ServerMessage) => sent.push({ lang, message }),
    toChurch: () => undefined,
    countListeners: () => 1,
  } as unknown as RealtimeHub;
  return { hub, sent };
}

/** Fails the first `failures` song-lyrics requests (as a rate-limited or flaky model does), then translates. */
class FlakyTranslator extends MockTextTranslator {
  failures: number;
  readonly leaveOut: string | null;
  constructor(failures: number, leaveOut: string | null = null) {
    super();
    this.failures = failures;
    this.leaveOut = leaveOut;
  }
  override async translate(request: TranslateRequest): Promise<Record<string, string>> {
    if (request.kind === 'song' && this.failures > 0) {
      this.failures--;
      this.calls.push(request);
      throw new Error('429 RESOURCE_EXHAUSTED');
    }
    const out = await super.translate(request);
    // A model that leaves one language out of a multi-language answer: the real translator then throws.
    if (request.kind === 'song' && this.leaveOut !== null && request.targets.length > 1 && request.targets.includes(this.leaveOut)) {
      throw new Error(`The translator left out: ${this.leaveOut}.`);
    }
    return out;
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

function service(translator: MockTextTranslator) {
  const { hub, sent } = fakeHub();
  const songs = new SongService({ translator, voice: new MockVoiceSynth(), hub, log: createLogger({ level: 'silent' }), languagesOf: () => ['ro', 'en', 'nb'], slugOf: () => 'betania', retryDelaysMs: [10, 10, 10] });
  const lyricsFor = (lang: string) => sent.filter((s) => s.lang === lang && s.message.t === 'song');
  return { songs, sent, lyricsFor };
}

describe('SongService: the section being sung reaches the listeners', () => {
  it('still reaches them when the first translation request fails', async () => {
    const translator = new FlakyTranslator(1);
    const { songs, lyricsFor } = service(translator);
    await songs.setCurrent('ch', verse);
    // Before the fix one failed request was final: nobody saw this section.
    assert.equal(lyricsFor('en').length, 0);
    await waitFor(() => lyricsFor('en').length > 0 && lyricsFor('nb').length > 0);
    const en = lyricsFor('en')[0]?.message;
    assert.ok(en?.t === 'song');
    assert.equal(en.text, `[en] ${verse.text}`);
    assert.equal(lyricsFor('ro').length, 0, 'nothing for the language it is sung in');
  });

  it('sends the other languages when the model keeps leaving one out of a combined answer', async () => {
    const translator = new FlakyTranslator(0, 'nb');
    const { songs, lyricsFor } = service(translator);
    await songs.setCurrent('ch', verse);
    await waitFor(() => lyricsFor('en').length > 0 && lyricsFor('nb').length > 0);
  });

  it('stops trying once the song has moved on', async () => {
    const translator = new FlakyTranslator(100);
    const { songs, sent } = service(translator);
    await songs.setCurrent('ch', verse);
    songs.clear('ch');
    const calls = translator.calls.length;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(translator.calls.length, calls);
    assert.equal(sent.length, 0);
  });
});
