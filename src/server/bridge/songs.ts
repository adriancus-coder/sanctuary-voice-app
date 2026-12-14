/**
 * Songs from the worship app, translated for the people listening.
 *
 * The worship app sends every section of the setlist ahead of time and then
 * says which section is being sung. Each section is translated as text once per
 * language (kept by the section's hash) and its voice is prepared before it is
 * needed; when a section starts, listeners get it in their language (screen 4)
 * and hear it read once. Nothing is produced for the language the song is sung
 * in.
 *
 * Everything here lives in memory only: translated lyrics and their voice are
 * dropped when the service stops, and the lyrics themselves when the worship
 * app disconnects. Voice is prepared only for languages someone is listening
 * to, and kept within a fixed amount of memory.
 */
import type { TextTranslator } from '../ai/text.ts';
import type { VoiceSynth } from '../ai/voice.ts';
import type { Logger } from '../logger.ts';
import type { RealtimeHub, ServerMessage } from '../live/realtime.ts';
import type { GlossaryHint } from '../glossary/glossary.ts';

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

interface Section extends IncomingSection {
  readonly translations: Map<string, string>;
}
interface Voice {
  readonly wav: Buffer;
  readonly durationMs: number;
}
interface ChurchSongs {
  readonly sections: Map<string, Section>;
  /** Section labels ("Strofa 2", "Refren") in each language. */
  readonly labels: Map<string, Map<string, string>>;
  /** Song titles in each language. */
  readonly titles: Map<string, Map<string, string>>;
  current: CurrentSong | null;
  /** The language songs are sung in, as last told by the worship app. */
  songLang: string | null;
}

export interface SongServiceDeps {
  readonly translator: TextTranslator | null;
  readonly voice: VoiceSynth | null;
  readonly hub: RealtimeHub;
  readonly log: Logger;
  /** The church's event languages. */
  readonly languagesOf: (churchId: string) => string[];
  readonly slugOf: (churchId: string) => string | undefined;
  /** The church's glossary terms that occur in a text, for the translation prompt; none when absent. */
  readonly glossaryFor?: (churchId: string, text: string, targets: readonly string[]) => GlossaryHint[];
  /** Total memory the prepared voices may take. */
  readonly voiceBudgetBytes?: number;
  /** Waits before asking again for a section being sung that came back untranslated. */
  readonly retryDelaysMs?: readonly number[];
  /** How long one translation may take before it counts as failed (and is asked for again). */
  readonly translateDeadlineMs?: number;
}

export interface SongStatus {
  readonly sections: number;
  /** Sections whose text is ready in every language that needs it. */
  readonly translated: number;
  readonly current: { readonly title: string; readonly label: string } | null;
}

const CONCURRENCY = 3;
const DEFAULT_VOICE_BUDGET = 48 * 1024 * 1024;
const MAX_SECTIONS = 600;
/** A section is sung for half a minute or so: try again quickly, then once more a little later. */
const RETRY_DELAYS_MS = [1000, 3000, 8000];
/**
 * A stanza comes back in a second or two. A request still unanswered after this
 * is treated as failed, so the retries can run: the model's SDK sets no time
 * limit of its own, and one stalled request used to hold the section (and every
 * later request for it, even after the worship app reconnected) for good.
 */
const TRANSLATE_DEADLINE_MS = 10_000;
/** Once the section's text is ready, how long its label and title may still take before it is sent without them. */
const WORDS_GRACE_MS = 1500;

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

/** Resolves when `work` settles or after `ms`, whichever comes first; never rejects. */
async function atMost(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work.catch(() => undefined), new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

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

export class SongService {
  readonly #d: SongServiceDeps;
  readonly #churches = new Map<string, ChurchSongs>();
  /** Prepared voices, oldest first; key `church|hash|lang`. */
  readonly #voices = new Map<string, Voice>();
  #voiceBytes = 0;
  readonly #voiceBudget: number;
  readonly #retryDelays: readonly number[];
  readonly #deadline: number;
  /**
   * The language the church's songs are sung in, as last told by `song.current`
   * (the setlist itself does not say). Remembered past a disconnect so the next
   * setlist is not translated into it.
   */
  readonly #songLangs = new Map<string, string>();
  /** Work in flight, so the same translation or voice is never requested twice. */
  readonly #pending = new Map<string, Promise<unknown>>();

  constructor(deps: SongServiceDeps) {
    this.#d = deps;
    this.#voiceBudget = deps.voiceBudgetBytes ?? DEFAULT_VOICE_BUDGET;
    this.#retryDelays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.#deadline = deps.translateDeadlineMs ?? TRANSLATE_DEADLINE_MS;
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
      c = { sections: new Map(), labels: new Map(), titles: new Map(), current: null, songLang: this.#songLangs.get(churchId) ?? null };
      this.#churches.set(churchId, c);
    }
    return c;
  }

  /** The languages a song must be translated into: every event language except the one it is sung in. */
  #targets(churchId: string, songLang: string | null): string[] {
    return this.#d.languagesOf(churchId).filter((l) => songLang === null || !sameLanguage(l, songLang));
  }

  /** The languages with someone listening right now (voice is prepared only for these). */
  #heard(churchId: string, songLang: string | null): string[] {
    return this.#targets(churchId, songLang).filter((l) => this.#d.hub.countListeners(churchId, l) > 0);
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

  #remember(church: ChurchSongs, incoming: IncomingSection): Section {
    const known = church.sections.get(incoming.hash);
    if (known) return known;
    if (church.sections.size >= MAX_SECTIONS) {
      const oldest = church.sections.keys().next().value;
      if (oldest !== undefined) church.sections.delete(oldest);
    }
    const section: Section = { ...incoming, translations: new Map() };
    church.sections.set(incoming.hash, section);
    return section;
  }

  // ── Text ────────────────────────────────────────────────────────────────
  async #translateSection(churchId: string, section: Section, songLang: string | null, only?: readonly string[]): Promise<void> {
    const translator = this.#d.translator;
    if (!translator) return;
    const missing = (only ?? this.#targets(churchId, songLang)).filter((l) => !section.translations.has(l));
    if (missing.length === 0) return;
    await this.#once(`text|${churchId}|${section.hash}|${missing.join(',')}`, async () => {
      try {
        const glossary = this.#d.glossaryFor?.(churchId, section.text, missing) ?? [];
        const request = translator.translate({ text: section.text, targets: missing, kind: 'song', ...(songLang !== null ? { source: songLang } : {}), ...(glossary.length > 0 ? { glossary } : {}) });
        const out = await withDeadline(request, this.#deadline, 'the song translation');
        for (const lang of missing) {
          const text = out[lang];
          if (typeof text === 'string' && text.trim().length > 0) section.translations.set(lang, text.trim());
        }
      } catch (err) {
        this.#d.log.warn('song translation failed', { churchId, hash: section.hash.slice(0, 12), error: String(err) });
      }
    });
  }

  async #translateLabel(churchId: string, church: ChurchSongs, label: string, songLang: string | null): Promise<void> {
    await this.#translateShort(churchId, church.labels, 'label', label, songLang);
  }

  async #translateTitle(churchId: string, church: ChurchSongs, title: string, songLang: string | null): Promise<void> {
    await this.#translateShort(churchId, church.titles, 'title', title, songLang);
  }

  /** A section label or a song title: translated once per language and remembered by its text. */
  async #translateShort(churchId: string, store: Map<string, Map<string, string>>, what: 'label' | 'title', original: string, songLang: string | null): Promise<void> {
    const translator = this.#d.translator;
    if (!translator || original.trim() === '') return;
    let known = store.get(original);
    if (!known) {
      known = new Map();
      store.set(original, known);
    }
    const done = known;
    const missing = this.#targets(churchId, songLang).filter((l) => !done.has(l));
    if (missing.length === 0) return;
    await this.#once(`${what}|${churchId}|${original}|${missing.join(',')}`, async () => {
      try {
        // Titles may name biblical people and places; section labels ("Refren") do not need the glossary.
        const glossary = what === 'title' ? (this.#d.glossaryFor?.(churchId, original, missing) ?? []) : [];
        const request = translator.translate({ text: original, targets: missing, kind: what === 'title' ? 'title' : 'interface', ...(songLang !== null ? { source: songLang } : {}), ...(glossary.length > 0 ? { glossary } : {}) });
        const out = await withDeadline(request, this.#deadline, `the song ${what} translation`);
        for (const lang of missing) {
          const text = out[lang];
          if (typeof text === 'string' && text.trim().length > 0) done.set(lang, text.trim());
        }
      } catch (err) {
        this.#d.log.warn(`song ${what} translation failed`, { churchId, error: String(err) });
      }
    });
  }

  // ── Voice ───────────────────────────────────────────────────────────────
  #voiceKey(churchId: string, hash: string, lang: string): string {
    return `${churchId}|${hash}|${lang}`;
  }

  async #prepareVoice(churchId: string, section: Section, lang: string): Promise<void> {
    const synth = this.#d.voice;
    const text = section.translations.get(lang);
    const key = this.#voiceKey(churchId, section.hash, lang);
    if (!synth || text === undefined || this.#voices.has(key)) return;
    await this.#once(`voice|${key}`, async () => {
      try {
        const spoken = await synth.speak(text);
        // Still wanted? The service may have stopped while this was being made.
        if (section.translations.get(lang) !== text) return;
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
  /**
   * The whole setlist, ahead of time. Translates every section; prepares the
   * voice of each song's first section for the languages being listened to
   * (later sections are prepared one step ahead, as the song moves).
   */
  async learn(churchId: string, sections: readonly IncomingSection[]): Promise<void> {
    const church = this.#church(churchId);
    const fresh = sections.map((s) => this.#remember(church, s));
    const songLang = church.songLang;
    const firstOfSong = new Set<string>();
    const seenTitles = new Set<string>();
    for (const s of fresh) {
      if (!seenTitles.has(s.title)) {
        seenTitles.add(s.title);
        firstOfSong.add(s.hash);
      }
    }
    const labels = [...new Set(fresh.map((s) => s.label))];
    const jobs: (() => Promise<void>)[] = [
      ...labels.map((label) => () => this.#translateLabel(churchId, church, label, songLang)),
      ...[...seenTitles].map((title) => () => this.#translateTitle(churchId, church, title, songLang)),
      ...fresh.map((section) => async () => {
        await this.#translateSection(churchId, section, songLang);
        if (firstOfSong.has(section.hash)) await Promise.all(this.#heard(churchId, songLang).map((lang) => this.#prepareVoice(churchId, section, lang)));
      }),
    ];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const job = jobs[next++];
        if (!job) return;
        await job();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  /** A section is being sung now. Resolves once listeners have been sent it. */
  async setCurrent(churchId: string, song: CurrentSong): Promise<void> {
    const church = this.#church(churchId);
    this.#singsIn(churchId, church, song.lang);
    church.current = song;
    const section = this.#remember(church, song);
    // The label and title are usually known from the setlist already; they never hold the section back for long.
    const words = Promise.all([this.#translateLabel(churchId, church, song.label, song.lang), this.#translateTitle(churchId, church, song.title, song.lang), song.nextLabel !== undefined ? this.#translateLabel(churchId, church, song.nextLabel, song.lang) : undefined]);
    await this.#translateSection(churchId, section, song.lang);
    if (church.current !== song) return; // moved on while translating
    await atMost(words, Math.min(WORDS_GRACE_MS, this.#deadline));
    if (church.current !== song) return;
    const slug = this.#d.slugOf(churchId);
    const send = (lang: string, withVoice: boolean): void => {
      const message = this.#message(churchId, church, song, lang, withVoice ? slug : undefined);
      if (message) this.#d.hub.toLanguage(churchId, lang, message);
    };
    const targets = this.#targets(churchId, song.lang);
    for (const lang of targets) send(lang, true);
    void this.#retryMissing(churchId, church, song, section, targets, send);

    // Voices that were not ready: make them, and let the phones read the section as soon as it is.
    const late = this.#heard(churchId, song.lang).filter((lang) => this.wav(churchId, section.hash, lang) === undefined && section.translations.has(lang));
    void Promise.all(
      late.map(async (lang) => {
        await this.#prepareVoice(churchId, section, lang);
        if (church.current === song && this.wav(churchId, section.hash, lang) !== undefined) send(lang, true);
      }),
    );

    // One step ahead: the next section's text and voice.
    const next = song.nextHash !== undefined ? church.sections.get(song.nextHash) : undefined;
    if (next) {
      void this.#translateSection(churchId, next, song.lang).then(() => Promise.all(this.#heard(churchId, song.lang).map((lang) => this.#prepareVoice(churchId, next, lang))));
    }
  }

  /**
   * The section being sung did not come back translated for some languages (the
   * translator failed, was rate limited, or left a language out of its answer).
   * Without this the listeners of those languages saw nothing for the whole
   * section: one failed request was final. Each missing language is asked for
   * again on its own (so one language the model keeps leaving out does not hold
   * back the others), a few times, and sent as soon as it arrives, for as long
   * as the section is still being sung.
   */
  async #retryMissing(churchId: string, church: ChurchSongs, song: CurrentSong, section: Section, targets: readonly string[], send: (lang: string, withVoice: boolean) => void): Promise<void> {
    if (!this.#d.translator) return;
    for (const delayMs of this.#retryDelays) {
      const missing = targets.filter((l) => !section.translations.has(l));
      if (missing.length === 0 || church.current !== song) return;
      this.#d.log.warn('song section not translated yet, trying again', { churchId, hash: section.hash.slice(0, 12), missing, inMs: delayMs });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (church.current !== song) return;
      await Promise.all(missing.map((lang) => this.#translateSection(churchId, section, song.lang, [lang])));
      if (church.current !== song) return;
      const arrived = missing.filter((l) => section.translations.has(l));
      for (const lang of arrived) send(lang, true);
      // Their voice too, for the phones listening now (sent again once it is ready, as for late voices).
      const heard = new Set(this.#heard(churchId, song.lang));
      void Promise.all(
        arrived
          .filter((lang) => heard.has(lang))
          .map(async (lang) => {
            await this.#prepareVoice(churchId, section, lang);
            if (church.current === song && this.wav(churchId, section.hash, lang) !== undefined) send(lang, true);
          }),
      );
    }
  }

  /** The songs are sung in this language: nothing is kept, or made, for it. */
  #singsIn(churchId: string, church: ChurchSongs, lang: string): void {
    if (church.songLang === lang) return;
    church.songLang = lang;
    this.#songLangs.set(churchId, lang);
    for (const section of church.sections.values()) {
      for (const l of [...section.translations.keys()]) if (sameLanguage(l, lang)) section.translations.delete(l);
    }
    for (const known of [...church.labels.values(), ...church.titles.values()]) {
      for (const l of [...known.keys()]) if (sameLanguage(l, lang)) known.delete(l);
    }
    for (const [key, voice] of this.#voices) {
      const [owner, , voiceLang] = key.split('|');
      if (owner !== churchId || voiceLang === undefined || !sameLanguage(voiceLang, lang)) continue;
      this.#voices.delete(key);
      this.#voiceBytes -= voice.wav.length;
    }
  }

  /**
   * The service started or the event languages changed: bring the known setlist
   * up to date (text for new languages, first voices for those being heard).
   */
  async relearn(churchId: string): Promise<void> {
    const church = this.#churches.get(churchId);
    if (!church || church.sections.size === 0) return;
    await this.learn(churchId, [...church.sections.values()]);
  }

  /** The song ended (or the worship app left): listeners go back to the speech. */
  clear(churchId: string): void {
    const church = this.#churches.get(churchId);
    if (!church?.current) return;
    church.current = null;
    this.#d.hub.toChurch(churchId, { t: 'song-clear' });
  }

  #message(churchId: string, church: ChurchSongs, song: CurrentSong, lang: string, slugForVoice: string | undefined): ServerMessage | null {
    const section = church.sections.get(song.hash);
    const text = section?.translations.get(lang);
    if (!section || text === undefined) return null;
    const next = song.nextHash !== undefined ? church.sections.get(song.nextHash) : undefined;
    const nextText = next?.translations.get(lang);
    const hasVoice = slugForVoice !== undefined && this.wav(churchId, section.hash, lang) !== undefined;
    return {
      t: 'song',
      hash: section.hash,
      title: church.titles.get(song.title)?.get(lang) ?? song.title,
      section: church.labels.get(song.label)?.get(lang) ?? song.label,
      text,
      nextLabel: song.nextLabel !== undefined ? (church.labels.get(song.nextLabel)?.get(lang) ?? song.nextLabel) : null,
      nextLine: nextText !== undefined ? firstLine(nextText) : null,
      audioUrl: hasVoice ? `/api/churches/${slugForVoice}/songs/${section.hash}/${encodeURIComponent(lang)}` : null,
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
    const church = this.#churches.get(churchId);
    const section = church?.current ? church.sections.get(church.current.hash) : undefined;
    if (!church?.current || !section) return null;
    return { hash: section.hash, translations: Object.fromEntries(section.translations) };
  }

  inSong(churchId: string): boolean {
    return this.#churches.get(churchId)?.current != null;
  }

  status(churchId: string): SongStatus {
    const church = this.#churches.get(churchId);
    if (!church) return { sections: 0, translated: 0, current: null };
    const targets = this.#targets(churchId, church.songLang);
    let translated = 0;
    for (const s of church.sections.values()) if (targets.length > 0 && targets.every((l) => s.translations.has(l))) translated++;
    return { sections: church.sections.size, translated, current: church.current ? { title: church.current.title, label: church.current.label } : null };
  }

  /** The service ended: translated lyrics and their voice are not kept. */
  forgetTranslations(churchId: string): void {
    const church = this.#churches.get(churchId);
    if (!church) return;
    for (const s of church.sections.values()) s.translations.clear();
    church.labels.clear();
    church.titles.clear();
    this.#dropVoices(churchId);
    this.clear(churchId);
  }

  /** The worship app left: nothing of its songs is kept. */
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
