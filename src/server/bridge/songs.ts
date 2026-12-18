/**
 * Songs from the worship app, translated for the people listening.
 *
 * The worship app sends the setlist's sections ahead of time and then says
 * which section is being sung. Listeners get the section in their language
 * (screen 4) and hear it read once. Nothing is produced for the language the
 * song is sung in.
 *
 * Fewer requests (2026-12-14: the free tier's 500 a day were spent in one
 * evening):
 *   - One request per song: its title, its section names and its sections,
 *     into every wanted language at once (`translateItems`).
 *   - Only into the languages someone is listening to right now, plus the
 *     language the worship app's translation screen shows (`screen.language`).
 *     The church's event languages are what a listener may choose from, not
 *     what songs are translated into. A language whose last listener leaves
 *     gets no new translations.
 *   - Kept on disk (song-store.ts) by text, languages, model and glossary
 *     terms: a song sung again, after a reconnect or next week, costs nothing.
 *   - Only the songs in the latest setlist are translated ahead.
 *
 * Order of work: the section being sung first (a small request, so a listener
 * who joins in a new language has it within about a second), then the rest of
 * that song or the song with the next section, then the rest of the setlist in
 * the background.
 *
 * When a section has no translation (the daily quota is spent, the model
 * failed), listeners get it as sung, marked as not translated, and the speech
 * is not paused for it (`setCurrent` says whether it was translated).
 *
 * Voices are prepared only for languages someone is listening to and are kept
 * in memory only, within a fixed budget.
 */
import type { ItemsRequest, TextTranslator } from '../ai/text.ts';
import { isQuotaSpent, type TextQuota } from '../ai/quota.ts';
import type { VoiceSynth } from '../ai/voice.ts';
import type { Logger } from '../logger.ts';
import type { RealtimeHub, ServerMessage } from '../live/realtime.ts';
import type { GlossaryHint } from '../glossary/glossary.ts';
import { engineErrorCode, type LiveEventInput } from '../live/event-log.ts';
import { glossaryKey, textHash, type SongPartKind, type SongPartKey, type SongTranslationStore } from './song-store.ts';

export interface IncomingSection {
  readonly hash: string;
  readonly text: string;
  readonly title: string;
  readonly label: string;
}
export interface CurrentSong extends IncomingSection {
  /** The language the song is sung in. */
  readonly lang: string;
  readonly nextLabel?: string | undefined;
  readonly nextHash?: string | undefined;
}

interface Part {
  readonly kind: SongPartKind;
  readonly text: string;
}
interface Song {
  readonly title: string;
  readonly sections: IncomingSection[];
}
interface Voice {
  readonly wav: Buffer;
  readonly durationMs: number;
}
interface ChurchSongs {
  readonly sections: Map<string, IncomingSection>;
  /** The songs of the latest setlist, in order (sections sung outside it are added at the end). */
  setlist: Song[];
  current: CurrentSong | null;
}

export interface SongServiceDeps {
  readonly translator: TextTranslator | null;
  readonly voice: VoiceSynth | null;
  readonly hub: RealtimeHub;
  readonly log: Logger;
  /** The church's event languages (what a listener may choose; not what songs are translated into). */
  readonly languagesOf: (churchId: string) => string[];
  readonly slugOf: (churchId: string) => string | undefined;
  /** The church's glossary terms that occur in a text, for the translation prompt; none when absent. */
  readonly glossaryFor?: (churchId: string, text: string, targets: readonly string[]) => GlossaryHint[];
  /** Where translations are kept; without it they live in memory only. */
  readonly store?: SongTranslationStore | null;
  /** The text model's daily quota: nothing is asked while it is spent. */
  readonly quota?: TextQuota | null;
  /**
   * The language songs are most likely sung in before the worship app has said
   * (the church's usual speaker language), so a setlist sent before the first
   * song can be translated ahead.
   */
  readonly likelySongLang?: (churchId: string) => string | null;
  /** A song section is on screen (every section), or the song ended (cleared, the worship app left, the service ended). */
  readonly onSongChange?: (churchId: string, inSong: boolean) => void;
  /** Total memory the prepared voices may take. */
  readonly voiceBudgetBytes?: number;
  /** Waits before asking again for a section being sung that came back untranslated. */
  readonly retryDelaysMs?: readonly number[];
  /** How long the section being sung may take before it counts as failed (and is asked for again). */
  readonly translateDeadlineMs?: number;
  /** How long a whole song may take. */
  readonly songDeadlineMs?: number;
  /** LIVE-STATUS: song events for the live event log (translated, from the cache, failed, held back by the quota). */
  readonly onEvent?: (churchId: string, event: LiveEventInput) => void;
}

/**
 * LIVE-STATUS: the section on screen, for the operator's status card:
 * `ready` translated into every language heard (this service), `cache` the same
 * but read from the kept translations of an earlier time, `waiting` not yet,
 * `quota` held back by the spent daily quota, `none` nobody to translate for.
 */
export type SongTextState = 'ready' | 'cache' | 'waiting' | 'quota' | 'none';

export interface SongStatus {
  readonly sections: number;
  /** Sections whose text is ready in every language being translated into. */
  readonly translated: number;
  /** The languages songs are being translated into now (heard, or on the worship app's screen). */
  readonly targets: readonly string[];
  readonly current: { readonly title: string; readonly label: string; readonly state?: SongTextState } | null;
}

const DEFAULT_VOICE_BUDGET = 48 * 1024 * 1024;
const MAX_SECTIONS = 600;
/** A section is sung for half a minute or so: try again quickly, then once more a little later. */
const RETRY_DELAYS_MS = [1000, 3000, 8000];
/**
 * The section being sung comes back in a second or two. A request still
 * unanswered after this counts as failed, so the retries can run: one stalled
 * request must not hold the section for good.
 */
const TRANSLATE_DEADLINE_MS = 10_000;
/** A whole song into a few languages is a longer answer. */
const SONG_DEADLINE_MS = 50_000;

/** "nb-NO", "no" and "nn" are all Norwegian for the purpose of "is this the song's language". */
export function sameLanguage(a: string, b: string): boolean {
  const base = (code: string): string => {
    const first = code.toLowerCase().split('-')[0] ?? '';
    return first === 'no' || first === 'nn' ? 'nb' : first;
  };
  return base(a) === base(b);
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

/** Settles as `work` does, or rejects once `ms` have passed. */
function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} took longer than ${String(ms)} ms`));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => {
    clearTimeout(timer);
  });
}

/** The title, the section names and the sections of a song, each once. */
function partsOf(song: Song): Part[] {
  const parts: Part[] = [];
  if (song.title.trim() !== '') parts.push({ kind: 'title', text: song.title });
  for (const label of new Set(song.sections.map((s) => s.label))) if (label.trim() !== '') parts.push({ kind: 'label', text: label });
  for (const s of song.sections) parts.push({ kind: 'section', text: s.text });
  return parts;
}

/** What the section being sung needs on screen: its text, its title, its name and the next name. */
function currentParts(song: CurrentSong): Part[] {
  const parts: Part[] = [{ kind: 'section', text: song.text }];
  if (song.title.trim() !== '') parts.push({ kind: 'title', text: song.title });
  if (song.label.trim() !== '') parts.push({ kind: 'label', text: song.label });
  if (song.nextLabel !== undefined && song.nextLabel.trim() !== '' && song.nextLabel !== song.label) parts.push({ kind: 'label', text: song.nextLabel });
  return parts;
}

export class SongService {
  readonly #d: SongServiceDeps;
  readonly #churches = new Map<string, ChurchSongs>();
  /** Prepared voices, oldest first; key `church|hash|lang`. */
  readonly #voices = new Map<string, Voice>();
  #voiceBytes = 0;
  readonly #voiceBudget: number;
  readonly #retryDelays: readonly number[];
  readonly #deadline: number;
  readonly #songDeadline: number;
  /** The language each church's songs are sung in (also on disk, when there is a store). */
  readonly #songLangs = new Map<string, string>();
  /** The language each church's worship app shows on its translation screen. */
  readonly #screenLangs = new Map<string, string>();
  /** Translations already read or made, in front of the store; key: see `#memoryKey`. */
  readonly #memory = new Map<string, string>();
  /** Work in flight, so the same translation or voice is never requested twice. */
  readonly #pending = new Map<string, Promise<unknown>>();
  /** Per church: the background run that translates the setlist ahead. */
  readonly #ahead = new Map<string, { again: boolean; done: Promise<void> }>();
  /** LIVE-STATUS: translations read from the store (not made in this run); keys as in `#memory`. */
  readonly #fromStore = new Set<string>();
  /** LIVE-STATUS: per church, the last song event logged (title|kind), so a song is logged once, not per section. */
  readonly #logged = new Map<string, string>();

  constructor(deps: SongServiceDeps) {
    this.#d = deps;
    this.#voiceBudget = deps.voiceBudgetBytes ?? DEFAULT_VOICE_BUDGET;
    this.#retryDelays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.#deadline = deps.translateDeadlineMs ?? TRANSLATE_DEADLINE_MS;
    this.#songDeadline = deps.songDeadlineMs ?? SONG_DEADLINE_MS;
  }

  get canTranslate(): boolean {
    return this.#d.translator !== null;
  }
  get canVoice(): boolean {
    return this.#d.voice !== null;
  }

  #church(churchId: string): ChurchSongs {
    let c = this.#churches.get(churchId);
    if (!c) {
      c = { sections: new Map(), setlist: [], current: null };
      this.#churches.set(churchId, c);
    }
    return c;
  }

  #quotaOpen(): boolean {
    return this.#d.quota?.open ?? true;
  }

  // ── Languages ───────────────────────────────────────────────────────────
  /**
   * The language the church's songs are sung in, as the worship app last said;
   * before it has said, the likely one (null when there is none).
   */
  #songLang(churchId: string): string | null {
    const known = this.#songLangs.get(churchId);
    if (known !== undefined) return known;
    const stored = this.#d.store?.songLanguage(churchId) ?? null;
    if (stored !== null) this.#songLangs.set(churchId, stored);
    return stored ?? this.#d.likelySongLang?.(churchId) ?? null;
  }

  /** The languages someone is listening to now. */
  #heard(churchId: string, songLang: string | null): string[] {
    const langs = new Set<string>();
    for (const c of this.#d.hub.consumers(churchId)) if (c.role === 'listener') langs.add(c.language);
    return [...langs].filter((l) => songLang === null || !sameLanguage(l, songLang));
  }

  /** The languages songs are translated into: the heard ones and the worship app's screen language. */
  #targets(churchId: string, songLang: string | null): string[] {
    const langs = new Set(this.#heard(churchId, songLang));
    const screen = this.#screenLangs.get(churchId);
    if (screen !== undefined && (songLang === null || !sameLanguage(screen, songLang))) langs.add(screen);
    return [...langs];
  }

  // ── Kept translations ──────────────────────────────────────────────────
  #partKey(churchId: string, part: Part, source: string, target: string): SongPartKey {
    // Section names do not need the glossary (as before); titles and lyrics may name biblical people and places.
    const hints = part.kind === 'label' ? [] : (this.#d.glossaryFor?.(churchId, part.text, [target]) ?? []);
    return { churchId, kind: part.kind, text: part.text, source, target, model: this.#d.translator?.model ?? 'unknown', glossary: glossaryKey(hints) };
  }

  #memoryKey(key: SongPartKey): string {
    return [key.churchId, key.kind, textHash(key.text), key.source, key.target, key.model, key.glossary].join('|');
  }

  #known(churchId: string, part: Part, source: string, target: string): string | undefined {
    const key = this.#partKey(churchId, part, source, target);
    const mk = this.#memoryKey(key);
    const inMemory = this.#memory.get(mk);
    if (inMemory !== undefined) return inMemory;
    const stored = this.#d.store?.get(key);
    if (stored !== undefined) {
      this.#memory.set(mk, stored);
      this.#fromStore.add(mk);
    }
    return stored;
  }

  #keep(churchId: string, part: Part, source: string, target: string, text: string): void {
    const key = this.#partKey(churchId, part, source, target);
    this.#memory.set(this.#memoryKey(key), text);
    try {
      this.#d.store?.put(key, text);
    } catch (err) {
      this.#d.log.warn('song translation not stored', { churchId, error: String(err) });
    }
  }

  #once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = this.#pending.get(key) as Promise<T> | undefined;
    if (running) return running;
    const promise = work().finally(() => {
      this.#pending.delete(key);
    });
    this.#pending.set(key, promise);
    return promise;
  }

  // ── Text ────────────────────────────────────────────────────────────────
  /**
   * Translates the parts not yet known into the languages that lack them, in
   * one request. Failures are logged, never thrown: what did not come back is
   * simply not known.
   */
  async #translate(churchId: string, parts: readonly Part[], langs: readonly string[], source: string, deadlineMs: number): Promise<void> {
    const translator = this.#d.translator;
    if (!translator || langs.length === 0 || !this.#quotaOpen()) return;
    const unique = [...new Map(parts.map((p) => [`${p.kind}|${p.text}`, p])).values()];
    const wanted = langs.filter((l) => unique.some((p) => this.#known(churchId, p, source, l) === undefined));
    if (wanted.length === 0) return;
    const todo = unique.filter((p) => wanted.some((l) => this.#known(churchId, p, source, l) === undefined));
    const workKey = `text|${churchId}|${source}|${[...wanted].sort().join(',')}|${todo
      .map((p) => `${p.kind}:${textHash(p.text).slice(0, 16)}`)
      .sort()
      .join(',')}`;
    await this.#once(workKey, async () => {
      const keyOf = new Map<string, Part>();
      const counts = { title: 0, label: 0, section: 0 };
      const items: Record<string, string> = {};
      for (const p of todo) {
        const key = `${p.kind === 'title' ? 't' : p.kind === 'label' ? 'l' : 's'}${String(++counts[p.kind])}`;
        keyOf.set(key, p);
        items[key] = p.text;
      }
      const glossaryText = todo
        .filter((p) => p.kind !== 'label')
        .map((p) => p.text)
        .join('\n');
      const glossary = this.#d.glossaryFor?.(churchId, glossaryText, wanted) ?? [];
      const request: ItemsRequest = { items, targets: wanted, source, kind: 'song', ...(glossary.length > 0 ? { glossary } : {}) };
      try {
        const work = translator.translateItems ? translator.translateItems(request) : this.#partByPart(translator, request, keyOf);
        const out = await withDeadline(work, deadlineMs, 'the song translation');
        this.#event(churchId, { kind: 'song_translated', code: wanted.join(','), detail: `parts=${String(todo.length)} languages=${wanted.join(',')}` });
        for (const lang of wanted) {
          for (const [key, part] of keyOf) {
            const text = out[lang]?.[key];
            if (typeof text === 'string' && text.trim().length > 0 && this.#known(churchId, part, source, lang) === undefined) this.#keep(churchId, part, source, lang, text.trim());
          }
        }
      } catch (err) {
        if (isQuotaSpent(err)) {
          this.#d.log.warn('song translation held back: the daily quota of the text model is spent', { churchId, until: new Date(err.until).toISOString() });
          this.#event(churchId, { kind: 'song_quota', code: 'quota', detail: `until ${new Date(err.until).toISOString()}` });
        } else {
          this.#d.log.warn('song translation failed', { churchId, parts: todo.length, languages: wanted, error: String(err) });
          this.#event(churchId, { kind: 'song_failed', code: engineErrorCode(String(err)), detail: `languages=${wanted.join(',')}: ${String(err)}` });
        }
      }
    });
  }

  /** For a translator without `translateItems`: each part on its own, into every language. */
  async #partByPart(translator: TextTranslator, request: ItemsRequest, keyOf: ReadonlyMap<string, Part>): Promise<Record<string, Record<string, string>>> {
    const out: Record<string, Record<string, string>> = {};
    for (const [key, part] of keyOf) {
      const kind = part.kind === 'section' ? 'song' : part.kind === 'title' ? 'title' : 'interface';
      const got = await translator.translate({ text: part.text, targets: request.targets, kind, ...(request.source !== undefined ? { source: request.source } : {}) });
      for (const [lang, text] of Object.entries(got)) (out[lang] ??= {})[key] = text;
    }
    return out;
  }

  /** Whether the section being sung is ready in this language. */
  #hasSection(churchId: string, song: CurrentSong, lang: string): boolean {
    return this.#known(churchId, { kind: 'section', text: song.text }, song.lang, lang) !== undefined;
  }

  // ── Ahead of time ──────────────────────────────────────────────────────
  /**
   * Translates the setlist ahead, one song per request, into the languages
   * wanted now: the song being sung first, then the one with the next section,
   * then the rest in order. One run per church; asking again while it runs
   * makes it go round once more. Resolves when it has finished.
   */
  #runAhead(churchId: string): Promise<void> {
    const running = this.#ahead.get(churchId);
    if (running) {
      running.again = true;
      return running.done;
    }
    const state = { again: true, done: Promise.resolve() };
    this.#ahead.set(churchId, state);
    state.done = (async () => {
      try {
        while (state.again) {
          state.again = false;
          await this.#aheadOnce(churchId);
        }
      } finally {
        this.#ahead.delete(churchId);
      }
    })();
    return state.done;
  }

  async #aheadOnce(churchId: string): Promise<void> {
    const church = this.#churches.get(churchId);
    const source = this.#songLang(churchId);
    if (!church || source === null || !this.#d.translator) return;
    const current = church.current;
    const byTitle = (title: string | undefined): Song | undefined => (title === undefined ? undefined : church.setlist.find((s) => s.title === title));
    const nextSection = current?.nextHash !== undefined ? church.sections.get(current.nextHash) : undefined;
    const order = [byTitle(current?.title), byTitle(nextSection?.title), ...church.setlist].filter((s): s is Song => s !== undefined);
    for (const song of new Set(order)) {
      if (!this.#quotaOpen() || this.#churches.get(churchId) !== church) return;
      const targets = this.#targets(churchId, source);
      if (targets.length === 0) return;
      await this.#translate(churchId, partsOf(song), targets, source, this.#songDeadline);
      // Voices: each song's first section, and the next section, for the languages being listened to.
      const toVoice = [song.sections[0], nextSection !== undefined && song.sections.includes(nextSection) ? nextSection : undefined].filter((s): s is IncomingSection => s !== undefined);
      const heard = this.#heard(churchId, source);
      await Promise.all(toVoice.flatMap((s) => heard.map((lang) => this.#prepareVoice(churchId, s, source, lang))));
    }
  }

  // ── Voice ───────────────────────────────────────────────────────────────
  #voiceKey(churchId: string, hash: string, lang: string): string {
    return `${churchId}|${hash}|${lang}`;
  }

  async #prepareVoice(churchId: string, section: IncomingSection, source: string, lang: string): Promise<void> {
    const synth = this.#d.voice;
    const text = this.#known(churchId, { kind: 'section', text: section.text }, source, lang);
    const key = this.#voiceKey(churchId, section.hash, lang);
    if (!synth || text === undefined || this.#voices.has(key)) return;
    await this.#once(`voice|${key}`, async () => {
      try {
        const spoken = await synth.speak(text);
        // Still wanted? The worship app may have left while this was being made.
        if (!this.#churches.has(churchId)) return;
        this.#voices.set(key, { wav: spoken.wav, durationMs: spoken.durationMs });
        this.#voiceBytes += spoken.wav.length;
        for (const [oldKey, old] of this.#voices) {
          if (this.#voiceBytes <= this.#voiceBudget || oldKey === key) break;
          this.#voices.delete(oldKey);
          this.#voiceBytes -= old.wav.length;
        }
      } catch (err) {
        this.#d.log.warn('song voice failed', { churchId, hash: section.hash.slice(0, 12), lang, error: String(err) });
      }
    });
  }

  /** A prepared voice, for the phone to fetch. */
  wav(churchId: string, hash: string, lang: string): Buffer | undefined {
    return this.#voices.get(this.#voiceKey(churchId, hash, lang))?.wav;
  }

  // ── From the worship app ────────────────────────────────────────────────
  #remember(church: ChurchSongs, incoming: IncomingSection): IncomingSection {
    const known = church.sections.get(incoming.hash);
    if (known) return known;
    if (church.sections.size >= MAX_SECTIONS) {
      const oldest = church.sections.keys().next().value;
      if (oldest !== undefined) church.sections.delete(oldest);
    }
    const section: IncomingSection = { hash: incoming.hash, text: incoming.text, title: incoming.title, label: incoming.label };
    church.sections.set(section.hash, section);
    return section;
  }

  /**
   * The setlist, ahead of time. It replaces the one before: only its songs are
   * translated ahead. Resolves once they are (or could not be).
   */
  learn(churchId: string, sections: readonly IncomingSection[]): Promise<void> {
    const church = this.#church(churchId);
    const songs: Song[] = [];
    const byTitle = new Map<string, Song>();
    for (const incoming of sections) {
      const section = this.#remember(church, incoming);
      let song = byTitle.get(section.title);
      if (!song) {
        song = { title: section.title, sections: [] };
        byTitle.set(section.title, song);
        songs.push(song);
      }
      if (!song.sections.includes(section)) song.sections.push(section);
    }
    church.setlist = songs;
    return this.#runAhead(churchId);
  }

  /**
   * A section is being sung now. Sends it to every listener in their language,
   * translating it first if it is not known yet, or as sung (marked) when it
   * cannot be. Resolves with whether it was translated for everyone who needs
   * it: only then is the speech paused for the song.
   */
  async setCurrent(churchId: string, song: CurrentSong): Promise<{ translated: boolean }> {
    const church = this.#church(churchId);
    this.#singsIn(churchId, song.lang);
    church.current = song;
    this.#d.onSongChange?.(churchId, true);
    const section = this.#remember(church, song);
    const inSetlist = church.setlist.find((s) => s.title === song.title);
    if (!inSetlist) church.setlist.push({ title: song.title, sections: [section] });
    else if (!inSetlist.sections.includes(section)) inSetlist.sections.push(section);

    const targets = this.#targets(churchId, song.lang);
    const parts = currentParts(song);
    const missing = targets.filter((l) => parts.some((p) => this.#known(churchId, p, song.lang, l) === undefined));
    if (missing.length > 0) await this.#translate(churchId, parts, missing, song.lang, this.#deadline);
    if (church.current !== song) return { translated: false }; // moved on (or cleared) while translating

    const slug = this.#d.slugOf(churchId);
    const send = (lang: string, withVoice: boolean): void => {
      this.#d.hub.toLanguage(churchId, lang, this.#message(churchId, church, song, lang, withVoice ? slug : undefined));
    };
    for (const lang of targets) send(lang, true);
    const untranslated = targets.filter((l) => !this.#hasSection(churchId, song, l));
    if (untranslated.length > 0) void this.#retryMissing(churchId, church, song, untranslated, send);
    // LIVE-STATUS: once per song, where its text came from (the made ones are logged when made).
    const state = this.#sectionState(churchId, song);
    if (state === 'cache') this.#eventOnce(churchId, song.title, { kind: 'song_cached', code: 'cache', detail: `languages=${targets.join(',')}` });
    if (state === 'quota') this.#eventOnce(churchId, song.title, { kind: 'song_quota', code: 'quota', detail: 'section on screen held back' });

    // Voices that were not ready: make them, and let the phones read the section as soon as it is.
    const late = this.#heard(churchId, song.lang).filter((lang) => this.wav(churchId, song.hash, lang) === undefined && this.#hasSection(churchId, song, lang));
    void Promise.all(
      late.map(async (lang) => {
        await this.#prepareVoice(churchId, section, song.lang, lang);
        if (church.current === song && this.wav(churchId, song.hash, lang) !== undefined) send(lang, true);
      }),
    );

    // Then the rest of this song (or the next one), then the rest of the setlist.
    void this.#runAhead(churchId);
    return { translated: untranslated.length === 0 };
  }

  /**
   * The section being sung did not come back translated for some languages
   * (the translator failed, was rate limited, or left a language out). Each is
   * asked for again on its own, a few times, and sent as soon as it arrives,
   * for as long as the section is still being sung. Not while the daily quota
   * is spent: then nothing is asked until it resets.
   */
  async #retryMissing(churchId: string, church: ChurchSongs, song: CurrentSong, langs: readonly string[], send: (lang: string, withVoice: boolean) => void): Promise<void> {
    if (!this.#d.translator) return;
    const parts = currentParts(song);
    for (const delayMs of this.#retryDelays) {
      const missing = langs.filter((l) => !this.#hasSection(churchId, song, l));
      if (missing.length === 0 || church.current !== song || !this.#quotaOpen()) return;
      this.#d.log.warn('song section not translated yet, trying again', { churchId, hash: song.hash.slice(0, 12), missing, inMs: delayMs });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (church.current !== song || !this.#quotaOpen()) return;
      await Promise.all(missing.map((lang) => this.#translate(churchId, parts, [lang], song.lang, this.#deadline)));
      if (church.current !== song) return;
      const arrived = missing.filter((l) => this.#hasSection(churchId, song, l));
      for (const lang of arrived) send(lang, true);
      const heard = new Set(this.#heard(churchId, song.lang));
      const section = church.sections.get(song.hash);
      if (!section) continue;
      void Promise.all(
        arrived
          .filter((lang) => heard.has(lang))
          .map(async (lang) => {
            await this.#prepareVoice(churchId, section, song.lang, lang);
            if (church.current === song && this.wav(churchId, song.hash, lang) !== undefined) send(lang, true);
          }),
      );
    }
  }

  /**
   * Someone started listening in a language (or the worship app's screen
   * switched to it). If nobody was hearing it, the section being sung is
   * translated first and sent, then the rest goes on in the background.
   */
  async languageHeard(churchId: string, lang: string): Promise<void> {
    const church = this.#churches.get(churchId);
    if (!church) return;
    const song = church.current;
    const source = song?.lang ?? this.#songLang(churchId);
    if (source === null || sameLanguage(lang, source)) return;
    if (song) {
      const parts = currentParts(song);
      if (parts.some((p) => this.#known(churchId, p, source, lang) === undefined)) {
        const had = this.#hasSection(churchId, song, lang);
        await this.#translate(churchId, parts, [lang], source, this.#deadline);
        // The phones in this language were shown the section as sung: now in their language (no voice, it already started).
        if (!had && church.current === song && this.#hasSection(churchId, song, lang)) this.#d.hub.toLanguage(churchId, lang, this.#message(churchId, church, song, lang, undefined));
      }
    }
    await this.#runAhead(churchId);
  }

  /** The language the worship app's translation screen shows (null: none). */
  setScreenLanguage(churchId: string, lang: string | null): Promise<void> {
    if (lang === null) {
      this.#screenLangs.delete(churchId);
      return Promise.resolve();
    }
    this.#screenLangs.set(churchId, lang);
    return this.languageHeard(churchId, lang);
  }

  /** The songs are sung in this language: nothing is made for it. */
  #singsIn(churchId: string, lang: string): void {
    if (this.#songLangs.get(churchId) === lang) return;
    this.#songLangs.set(churchId, lang);
    try {
      this.#d.store?.setSongLanguage(churchId, lang);
    } catch (err) {
      this.#d.log.warn('song language not stored', { churchId, error: String(err) });
    }
    for (const [key, voice] of this.#voices) {
      const [owner, , voiceLang] = key.split('|');
      if (owner !== churchId || voiceLang === undefined || !sameLanguage(voiceLang, lang)) continue;
      this.#voices.delete(key);
      this.#voiceBytes -= voice.wav.length;
    }
  }

  /**
   * The service started, the event languages changed or the worship app's
   * settings changed: translate what the setlist still needs.
   */
  relearn(churchId: string): Promise<void> {
    const church = this.#churches.get(churchId);
    if (!church || church.setlist.length === 0) return Promise.resolve();
    return this.#runAhead(churchId);
  }

  /** The song ended (or the worship app left): listeners go back to the speech. */
  clear(churchId: string): void {
    const church = this.#churches.get(churchId);
    if (!church?.current) return;
    church.current = null;
    this.#d.hub.toChurch(churchId, { t: 'song-clear' });
    this.#d.onSongChange?.(churchId, false);
  }

  /** The section in one language: translated when it is, otherwise as sung, marked as not translated. */
  #message(churchId: string, church: ChurchSongs, song: CurrentSong, lang: string, slugForVoice: string | undefined): ServerMessage {
    const source = song.lang;
    const next = song.nextHash !== undefined ? church.sections.get(song.nextHash) : undefined;
    const text = this.#known(churchId, { kind: 'section', text: song.text }, source, lang);
    if (text === undefined) {
      return {
        t: 'song',
        hash: song.hash,
        title: song.title,
        section: song.label,
        text: song.text,
        nextLabel: song.nextLabel ?? null,
        nextLine: next !== undefined ? firstLine(next.text) : null,
        audioUrl: null,
        translated: false,
      };
    }
    const nextText = next !== undefined ? this.#known(churchId, { kind: 'section', text: next.text }, source, lang) : undefined;
    const label = (original: string): string => (original.trim() === '' ? original : (this.#known(churchId, { kind: 'label', text: original }, source, lang) ?? original));
    const hasVoice = slugForVoice !== undefined && this.wav(churchId, song.hash, lang) !== undefined;
    return {
      t: 'song',
      hash: song.hash,
      title: song.title.trim() === '' ? song.title : (this.#known(churchId, { kind: 'title', text: song.title }, source, lang) ?? song.title),
      section: label(song.label),
      text,
      nextLabel: song.nextLabel !== undefined ? label(song.nextLabel) : null,
      nextLine: nextText !== undefined ? firstLine(nextText) : null,
      audioUrl: hasVoice ? `/api/churches/${slugForVoice}/songs/${song.hash}/${encodeURIComponent(lang)}` : null,
      translated: true,
    };
  }

  /** What a phone that joins mid-song should show (no voice: the section already started). */
  currentFor(churchId: string, lang: string): ServerMessage | null {
    const church = this.#churches.get(churchId);
    if (!church?.current || sameLanguage(lang, church.current.lang)) return null;
    return this.#message(churchId, church, church.current, lang, undefined);
  }

  /** The section being sung, in every language it was translated into (for the worship app's screens). */
  currentTranslations(churchId: string): { hash: string; translations: Record<string, string> } | null {
    const song = this.#churches.get(churchId)?.current;
    if (!song) return null;
    const translations: Record<string, string> = {};
    for (const lang of this.#targets(churchId, song.lang)) {
      const text = this.#known(churchId, { kind: 'section', text: song.text }, song.lang, lang);
      if (text !== undefined) translations[lang] = text;
    }
    return { hash: song.hash, translations };
  }

  /** LIVE-STATUS: the section on screen: translated (now or from the cache), waiting, or held back. */
  #sectionState(churchId: string, song: CurrentSong): SongTextState {
    const targets = this.#targets(churchId, song.lang);
    if (targets.length === 0) return 'none';
    const part = { kind: 'section' as const, text: song.text };
    const missing = targets.filter((l) => this.#known(churchId, part, song.lang, l) === undefined);
    if (missing.length > 0) return this.#quotaOpen() ? 'waiting' : 'quota';
    const fromStore = targets.some((l) => this.#fromStore.has(this.#memoryKey(this.#partKey(churchId, part, song.lang, l))));
    return fromStore ? 'cache' : 'ready';
  }

  #event(churchId: string, event: LiveEventInput): void {
    try {
      this.#d.onEvent?.(churchId, event);
    } catch {
      /* the event log never breaks the songs */
    }
  }

  #eventOnce(churchId: string, title: string, event: LiveEventInput): void {
    const key = `${title}|${event.kind}`;
    if (this.#logged.get(churchId) === key) return;
    this.#logged.set(churchId, key);
    this.#event(churchId, event);
  }

  inSong(churchId: string): boolean {
    return this.#churches.get(churchId)?.current != null;
  }

  status(churchId: string): SongStatus {
    const church = this.#churches.get(churchId);
    const source = this.#songLang(churchId);
    const targets = this.#targets(churchId, source);
    if (!church) return { sections: 0, translated: 0, targets, current: null };
    const sections = church.setlist.flatMap((s) => s.sections);
    let translated = 0;
    if (source !== null && targets.length > 0) {
      for (const s of sections) if (targets.every((l) => this.#known(churchId, { kind: 'section', text: s.text }, source, l) !== undefined)) translated++;
    }
    return { sections: sections.length, translated, targets, current: church.current ? { title: church.current.title, label: church.current.label, state: this.#sectionState(churchId, church.current) } : null };
  }

  /** The service ended: the voices go; translations stay on disk for the next time the song is sung. */
  forgetTranslations(churchId: string): void {
    for (const key of [...this.#memory.keys()]) {
      if (!key.startsWith(`${churchId}|`)) continue;
      this.#memory.delete(key);
      this.#fromStore.delete(key);
    }
    this.#logged.delete(churchId);
    this.#dropVoices(churchId);
    this.clear(churchId);
  }

  /** The worship app left: its setlist goes (it sends it again on reconnect); kept translations stay. */
  forget(churchId: string): void {
    this.clear(churchId);
    this.#dropVoices(churchId);
    this.#churches.delete(churchId);
  }

  #dropVoices(churchId: string): void {
    for (const [key, voice] of this.#voices) {
      if (!key.startsWith(`${churchId}|`)) continue;
      this.#voices.delete(key);
      this.#voiceBytes -= voice.wav.length;
    }
  }
}
