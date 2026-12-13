/**
 * Quick signals, prepared in advance and delivered at once.
 *
 * A signal is a short cue ("We stand") the operator sends to the whole room. A
 * tap must reach every listener immediately, in their own language, with a
 * voice cue — so nothing is translated or synthesized at tap time. Instead,
 * `prepare` runs ahead of the service (when the languages or the list change,
 * and when Start is pressed) and makes sure that, for every signal and every
 * event language, there is a text and a voice cue stored and ready.
 *
 * Text comes from the signal's own translations where it has one; otherwise it
 * is translated once from the signal's source text and kept. Where neither is
 * available (no translator configured) the listener gets English — never
 * Romanian. The voice cue is optional: without a voice provider the banner
 * still arrives, silently.
 *
 * "Alt mesaj" (a typed message to everyone) is the one thing translated on the
 * spot. Its banner goes out as soon as the text is translated; the voice follows
 * a moment later (synthesized then, kept in memory for a few minutes) as a
 * `signal-audio` message the phone plays only while that banner is still up.
 */
import { createHash } from 'node:crypto';
import type { DB } from '../db/db.ts';
import type { Logger } from '../logger.ts';
import { newId, nowIso } from '../ids.ts';
import { unavailable } from '../errors.ts';
import type { ChurchStore } from '../churches/churches.ts';
import type { ChurchLanguageStore } from '../churches/languages.ts';
import type { TextTranslator } from '../ai/text.ts';
import type { VoiceSynth } from '../ai/voice.ts';
import type { RealtimeHub } from './realtime.ts';
import type { ChurchSignalStore } from './operator-store.ts';
import type { SignalDef } from './signals.ts';
import { hintsKey, type GlossaryHint } from '../glossary/glossary.ts';

export const SIGNAL_BANNER_MS = 6000;
export const TYPED_BANNER_MS = 12_000;
const PREPARE_CONCURRENCY = 4;
/** How long the spoken form of a typed message can still be fetched. */
export const TYPED_CUE_TTL_MS = 5 * 60_000;
const TYPED_CUE_MAX = 200;

function baseOf(lang: string): string {
  return lang.toLowerCase().split('-')[0] ?? lang;
}
function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** The text a signal is translated from: English if it has it, else Romanian, Norwegian, or whatever it has. */
export function sourceOf(def: SignalDef): { lang: string; text: string } | null {
  for (const lang of ['en', 'ro', 'nb']) {
    const text = def.translations[lang];
    if (text !== undefined && text.length > 0) return { lang, text };
  }
  const first = Object.entries(def.translations).find(([, text]) => text.length > 0);
  return first ? { lang: first[0], text: first[1] } : null;
}

export interface SignalCue {
  readonly signalId: string;
  readonly language: string;
  readonly sourceHash: string;
  readonly text: string;
  readonly hasAudio: boolean;
  readonly durationMs: number;
}
interface CueRow {
  signal_id: string;
  language: string;
  source_hash: string;
  text: string;
  has_audio: number;
  duration_ms: number;
}
const CUE_COLUMNS = 'signal_id, language, source_hash, text, wav IS NOT NULL AS has_audio, duration_ms';
function toCue(r: CueRow): SignalCue {
  return { signalId: r.signal_id, language: r.language, sourceHash: r.source_hash, text: r.text, hasAudio: r.has_audio === 1, durationMs: r.duration_ms };
}

export class SignalCueStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }
  get(churchId: string, signalId: string, language: string): SignalCue | undefined {
    const row = this.#db.prepare(`SELECT ${CUE_COLUMNS} FROM signal_cue WHERE church_id = ? AND signal_id = ? AND language = ?`).get(churchId, signalId, language) as CueRow | undefined;
    return row ? toCue(row) : undefined;
  }
  list(churchId: string): SignalCue[] {
    return (this.#db.prepare(`SELECT ${CUE_COLUMNS} FROM signal_cue WHERE church_id = ?`).all(churchId) as CueRow[]).map(toCue);
  }
  wav(churchId: string, signalId: string, language: string): Buffer | undefined {
    const row = this.#db.prepare('SELECT wav FROM signal_cue WHERE church_id = ? AND signal_id = ? AND language = ?').get(churchId, signalId, language) as { wav: Buffer | null } | undefined;
    return row?.wav ?? undefined;
  }
  /** Stores a text for a language, dropping any voice cue made from a different text. */
  putText(churchId: string, signalId: string, language: string, sourceHash: string, text: string): void {
    this.#db
      .prepare(
        `INSERT INTO signal_cue (church_id, signal_id, language, source_hash, text, wav, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)
         ON CONFLICT (church_id, signal_id, language) DO UPDATE SET
           wav = CASE WHEN signal_cue.text = excluded.text THEN signal_cue.wav ELSE NULL END,
           duration_ms = CASE WHEN signal_cue.text = excluded.text THEN signal_cue.duration_ms ELSE 0 END,
           source_hash = excluded.source_hash, text = excluded.text`,
      )
      .run(churchId, signalId, language, sourceHash, text, nowIso());
  }
  putAudio(churchId: string, signalId: string, language: string, wav: Buffer, durationMs: number): void {
    this.#db.prepare('UPDATE signal_cue SET wav = ?, duration_ms = ? WHERE church_id = ? AND signal_id = ? AND language = ?').run(wav, durationMs, churchId, signalId, language);
  }
  /** Removes cues for signals or languages the church no longer has. */
  prune(churchId: string, signalIds: readonly string[], languages: readonly string[]): void {
    const keepSignals = new Set(signalIds);
    const keepLanguages = new Set(languages);
    const remove = this.#db.prepare('DELETE FROM signal_cue WHERE church_id = ? AND signal_id = ? AND language = ?');
    for (const cue of this.list(churchId)) {
      if (!keepSignals.has(cue.signalId) || !keepLanguages.has(cue.language)) remove.run(churchId, cue.signalId, cue.language);
    }
  }
}

/**
 * The spoken form of typed messages, per language, held in memory only: a typed
 * message is said once and then forgotten, so it never goes to the database.
 */
export class TypedCueCache {
  readonly #entries = new Map<string, { churchId: string; wav: Buffer; expiresAt: number }>();
  readonly #now: () => number;
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }
  static #key(id: string, language: string): string {
    return `${id}\u0000${language}`;
  }
  put(churchId: string, id: string, language: string, wav: Buffer): void {
    const now = this.#now();
    for (const [key, entry] of this.#entries) if (entry.expiresAt <= now) this.#entries.delete(key);
    while (this.#entries.size >= TYPED_CUE_MAX) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
    this.#entries.set(TypedCueCache.#key(id, language), { churchId, wav, expiresAt: now + TYPED_CUE_TTL_MS });
  }
  get(churchId: string, id: string, language: string): Buffer | undefined {
    const entry = this.#entries.get(TypedCueCache.#key(id, language));
    if (entry?.churchId !== churchId || entry.expiresAt <= this.#now()) return undefined;
    return entry.wav;
  }
}

export interface SignalLanguageStatus {
  readonly code: string;
  readonly text: string;
  /** False when the listener would get the English fallback. */
  readonly translated: boolean;
  readonly voiced: boolean;
}
export interface SignalStatus {
  readonly id: string;
  readonly translations: Readonly<Record<string, string>>;
  readonly languages: readonly SignalLanguageStatus[];
}

export interface SignalServiceDeps {
  readonly signals: ChurchSignalStore;
  readonly cues: SignalCueStore;
  readonly typedCues?: TypedCueCache;
  readonly languages: ChurchLanguageStore;
  readonly churches: ChurchStore;
  readonly hub: RealtimeHub;
  readonly translator: TextTranslator | null;
  readonly voice: VoiceSynth | null;
  readonly log: Logger;
  /** The church's glossary terms that occur in a text, for the translation prompt; none when absent. */
  readonly glossaryFor?: (churchId: string, text: string, targets: readonly string[]) => GlossaryHint[];
}

async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      if (item !== undefined) await work(item);
    }
  });
  await Promise.all(runners);
}

export class SignalService {
  readonly #d: SignalServiceDeps;
  readonly #preparing = new Map<string, Promise<void>>();
  readonly typedCues: TypedCueCache;

  constructor(deps: SignalServiceDeps) {
    this.#d = deps;
    this.typedCues = deps.typedCues ?? new TypedCueCache();
  }

  get canTranslate(): boolean {
    return this.#d.translator !== null;
  }
  get canVoice(): boolean {
    return this.#d.voice !== null;
  }

  #eventLanguages(churchId: string): string[] {
    return this.#d.languages.list(churchId).map((l) => l.code);
  }

  /** The text a listener of `lang` gets for a signal, and whether it is really in their language. */
  textFor(churchId: string, def: SignalDef, lang: string): { text: string; translated: boolean } {
    const own = def.translations[baseOf(lang)];
    if (own !== undefined && own.length > 0) return { text: own, translated: true };
    const source = sourceOf(def);
    const cue = this.#d.cues.get(churchId, def.id, lang);
    if (source && cue?.sourceHash === hashOf(`${source.lang}:${source.text}`)) return { text: cue.text, translated: true };
    // English, never Romanian; the id only if the signal has no usable text at all.
    return { text: def.translations['en'] ?? source?.text ?? def.id, translated: false };
  }

  status(churchId: string): SignalStatus[] {
    const langs = this.#eventLanguages(churchId);
    return this.#d.signals.list(churchId).map((def) => ({
      id: def.id,
      translations: def.translations,
      languages: langs.map((code) => {
        const { text, translated } = this.textFor(churchId, def, code);
        const cue = this.#d.cues.get(churchId, def.id, code);
        return { code, text, translated, voiced: cue !== undefined && cue.hasAudio && cue.text === text };
      }),
    }));
  }

  /**
   * Makes every signal ready in every event language. Safe to call often: it
   * only does the missing work, and calls for one church run one after another.
   */
  prepare(churchId: string): Promise<void> {
    const previous = this.#preparing.get(churchId) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(() => this.#prepare(churchId))
      .finally(() => {
        if (this.#preparing.get(churchId) === run) this.#preparing.delete(churchId);
      });
    this.#preparing.set(churchId, run);
    return run;
  }

  async #prepare(churchId: string): Promise<void> {
    const langs = this.#eventLanguages(churchId);
    const defs = this.#d.signals.list(churchId);
    this.#d.cues.prune(
      churchId,
      defs.map((d) => d.id),
      langs,
    );
    const { translator, voice, cues, log } = this.#d;

    // 1. Text: translate what the signal does not carry itself.
    await pool(defs, PREPARE_CONCURRENCY, async (def) => {
      const source = sourceOf(def);
      if (!source) return;
      // The glossary lines that apply are part of the key: editing one of them retranslates the signal.
      const glossary = this.#glossary(churchId, source.text, langs);
      const sourceHash = hashOf(`${source.lang}:${source.text}${glossary.length > 0 ? `\n${hintsKey(glossary)}` : ''}`);
      const missing: string[] = [];
      for (const lang of langs) {
        const own = def.translations[baseOf(lang)];
        if (own !== undefined && own.length > 0) {
          cues.putText(churchId, def.id, lang, sourceHash, own);
        } else if (cues.get(churchId, def.id, lang)?.sourceHash !== sourceHash) {
          missing.push(lang);
        }
      }
      if (missing.length === 0 || !translator) return;
      try {
        const out = await translator.translate({ text: source.text, source: source.lang, targets: missing, kind: 'notice', ...(glossary.length > 0 ? { glossary } : {}) });
        for (const lang of missing) {
          const text = out[lang];
          if (text !== undefined) cues.putText(churchId, def.id, lang, sourceHash, text);
        }
      } catch (err) {
        log.warn('signal translation failed', { churchId, signal: def.id, error: String(err) });
      }
    });

    // 2. Voice: one cue per signal and language that has a text of its own.
    if (!voice) return;
    const toVoice = cues.list(churchId).filter((cue) => !cue.hasAudio);
    await pool(toVoice, PREPARE_CONCURRENCY, async (cue) => {
      try {
        const phrase = await voice.speak(cue.text);
        cues.putAudio(churchId, cue.signalId, cue.language, phrase.wav, phrase.durationMs);
      } catch (err) {
        log.warn('signal voice cue failed', { churchId, signal: cue.signalId, language: cue.language, error: String(err) });
      }
    });
  }

  /** Sends a signal to every listener at once, each in their language. False when there is no such signal. */
  fire(churchId: string, signalId: string): boolean {
    const def = this.#d.signals.get(churchId, signalId);
    if (!def) return false;
    const slug = this.#d.churches.getById(churchId)?.slug ?? '';
    for (const lang of this.#eventLanguages(churchId)) {
      const { text } = this.textFor(churchId, def, lang);
      const cue = this.#d.cues.get(churchId, def.id, lang);
      const voiced = cue !== undefined && cue.hasAudio && cue.text === text;
      const audioUrl = voiced ? `/api/churches/${encodeURIComponent(slug)}/cues/${encodeURIComponent(def.id)}/${encodeURIComponent(lang)}?v=${hashOf(text).slice(0, 8)}` : null;
      this.#d.hub.toLanguage(churchId, lang, { t: 'signal', id: def.id, text, audioUrl, leavesInMs: SIGNAL_BANNER_MS });
    }
    return true;
  }

  cancel(churchId: string, id: string): void {
    this.#d.hub.toChurch(churchId, { t: 'signal-cancel', id });
  }

  /** "Alt mesaj": a typed message, translated on the spot and shown to everyone as a banner. */
  async broadcast(churchId: string, text: string): Promise<{ id: string; texts: Record<string, string> }> {
    const texts = await this.translateFor(churchId, text, this.#eventLanguages(churchId));
    const id = newId('msg');
    for (const [lang, translated] of Object.entries(texts)) {
      this.#d.hub.toLanguage(churchId, lang, { t: 'signal', id, text: translated, audioUrl: null, leavesInMs: TYPED_BANNER_MS });
    }
    // The voice follows the banner: the banner is never held back for it.
    this.#voiceTyped(churchId, id, texts);
    return { id, texts };
  }

  /** Says a typed message in each language and tells that language's listeners where to fetch it. */
  #voiceTyped(churchId: string, id: string, texts: Readonly<Record<string, string>>): void {
    const voice = this.#d.voice;
    if (!voice) return;
    const slug = this.#d.churches.getById(churchId)?.slug ?? '';
    const done = pool(Object.entries(texts), PREPARE_CONCURRENCY, async ([lang, text]) => {
      try {
        const phrase = await voice.speak(text);
        this.typedCues.put(churchId, id, lang, phrase.wav);
        const audioUrl = `/api/churches/${encodeURIComponent(slug)}/said/${encodeURIComponent(id)}/${encodeURIComponent(lang)}`;
        this.#d.hub.toLanguage(churchId, lang, { t: 'signal-audio', id, audioUrl });
      } catch (err) {
        this.#d.log.warn('typed message voice failed', { churchId, language: lang, error: String(err) });
      }
    });
    this.#lastTypedVoice = done;
  }

  #lastTypedVoice: Promise<void> = Promise.resolve();
  /** For tests: resolves once the voice of the latest typed message is out. */
  typedVoiceSettled(): Promise<void> {
    return this.#lastTypedVoice;
  }

  #glossary(churchId: string, text: string, targets: readonly string[]): GlossaryHint[] {
    return this.#d.glossaryFor?.(churchId, text, targets) ?? [];
  }

  /** Translates typed text into the given languages, failing loudly rather than sending the wrong language. */
  async translateFor(churchId: string, text: string, targets: readonly string[]): Promise<Record<string, string>> {
    if (targets.length === 0) return {};
    const translator = this.#d.translator;
    if (!translator) throw unavailable('Text translation is not configured, so a typed message cannot be sent in the listeners’ languages.', 'translator_unavailable');
    try {
      const glossary = this.#glossary(churchId, text, targets);
      return await translator.translate({ text, targets, kind: 'notice', ...(glossary.length > 0 ? { glossary } : {}) });
    } catch (err) {
      this.#d.log.warn('typed message translation failed', { churchId, error: String(err) });
      throw unavailable('The message could not be translated just now. Try again.', 'translator_failed');
    }
  }
}
