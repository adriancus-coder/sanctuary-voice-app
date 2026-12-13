/**
 * Listener interface strings for a language the app does not ship.
 *
 * The listener app is written out for 26 languages (src/i18n). A church can
 * add any other language, also in the middle of a service, so for those the
 * text model translates the English strings once, with the church's glossary,
 * and they are kept in the church's interface strings (unreviewed: the owner
 * can still correct them). Until they are there, listeners see English, and
 * the bundle says `pending` so the app asks again and swaps when they arrive.
 *
 * Only the church's own event languages are generated, so a public request
 * cannot make the server pay for arbitrary languages. One request per church
 * and language runs at a time; after a failure the next try waits a minute.
 */
import { BASE_LOCALE, CATALOGS } from '../../i18n/catalog.ts';
import { builtInLocale, validString } from '../../i18n/resolve.ts';
import type { GlossaryHint } from '../glossary/glossary.ts';
import type { TextTranslator } from '../ai/text.ts';
import type { Logger } from '../logger.ts';
import type { InterfaceStringStore } from './store.ts';

/** How a language's listener strings stand for one church. */
export type InterfaceStatus = 'built-in' | 'ready' | 'pending' | 'unavailable';

export const RETRY_AFTER_FAILURE_MS = 60_000;

export interface InterfaceGeneratorDeps {
  readonly store: InterfaceStringStore;
  readonly translator: TextTranslator | null;
  readonly log: Logger;
  /** The church's event languages: only these are generated. */
  readonly languagesOf: (churchId: string) => readonly string[];
  /** The glossary lines that apply to a text, for the prompt. */
  readonly glossaryFor?: (churchId: string, text: string, targets: readonly string[]) => GlossaryHint[];
  readonly now?: () => number;
}

export class InterfaceStringGenerator {
  readonly #d: InterfaceGeneratorDeps;
  readonly #running = new Map<string, Promise<void>>();
  readonly #failedAt = new Map<string, number>();

  constructor(deps: InterfaceGeneratorDeps) {
    this.#d = deps;
  }

  /** Where a language stands for a church, without starting anything. */
  status(churchId: string, lang: string): InterfaceStatus {
    const code = lang.toLowerCase();
    if (builtInLocale(code) !== null) return 'built-in';
    if (this.#d.store.languages(churchId).includes(code)) return 'ready';
    if (this.#d.translator === null || !this.#offered(churchId, code)) return 'unavailable';
    return 'pending';
  }

  /**
   * Starts generating a language's strings when it needs them and can have
   * them; resolves when that attempt is over (never rejects). A language that
   * is built in, already generated, not offered by the church, or without a
   * translator is left alone.
   */
  ensure(churchId: string, lang: string): Promise<void> {
    const code = lang.toLowerCase();
    if (this.status(churchId, code) !== 'pending') return Promise.resolve();
    const key = `${churchId}:${code}`;
    const running = this.#running.get(key);
    if (running !== undefined) return running;
    const failedAt = this.#failedAt.get(key);
    if (failedAt !== undefined && this.#now() - failedAt < RETRY_AFTER_FAILURE_MS) return Promise.resolve();
    const job = this.#generate(churchId, code)
      .then(() => {
        this.#failedAt.delete(key);
      })
      .catch((err: unknown) => {
        this.#failedAt.set(key, this.#now());
        this.#d.log.warn('listener interface translation failed', {
          churchId,
          language: code,
          error: String(err),
        });
      })
      .finally(() => {
        this.#running.delete(key);
      });
    this.#running.set(key, job);
    return job;
  }

  /** Starts every event language of a church that needs strings (in the background). */
  ensureAll(churchId: string): void {
    for (const lang of this.#d.languagesOf(churchId)) void this.ensure(churchId, lang);
  }

  async #generate(churchId: string, lang: string): Promise<void> {
    const translator = this.#d.translator;
    if (translator === null) return;
    const english = CATALOGS[BASE_LOCALE] ?? {};
    const glossary = this.#d.glossaryFor?.(churchId, Object.values(english).join('\n'), [lang]) ?? [];
    let translated: Record<string, string>;
    if (translator.translateStrings) {
      translated = await translator.translateStrings({
        strings: english,
        target: lang,
        ...(glossary.length > 0 ? { glossary } : {}),
      });
    } else {
      translated = {};
      for (const [key, text] of Object.entries(english)) {
        const out = await translator.translate({
          text,
          targets: [lang],
          source: BASE_LOCALE,
          kind: 'interface',
          ...(glossary.length > 0 ? { glossary } : {}),
        });
        const value = out[lang];
        if (value !== undefined) translated[key] = value;
      }
    }
    // A string that lost a placeholder (or the label/hint split) would break the
    // screen; it is left out, so English stands in for that one string.
    const entries = Object.keys(english)
      .map((key) => ({ key, value: (translated[key] ?? '').trim() }))
      .filter((e) => validString(e.key, e.value));
    if (entries.length === 0) throw new Error('no usable strings came back');
    // Strings the owner already edited stay as they are.
    const reviewed = new Set(
      this.#d.store
        .listForReview(churchId, lang)
        .filter((r) => r.reviewed)
        .map((r) => r.key),
    );
    this.#d.store.upsertMany(
      churchId,
      lang,
      entries.filter((e) => !reviewed.has(e.key)).map((e) => ({ ...e, reviewed: false })),
    );
    const dropped = Object.keys(english).length - entries.length;
    this.#d.log.info('listener interface translated', {
      churchId,
      language: lang,
      strings: entries.length,
      ...(dropped > 0 ? { dropped } : {}),
    });
  }

  #offered(churchId: string, lang: string): boolean {
    return this.#d.languagesOf(churchId).some((l) => l.toLowerCase() === lang);
  }

  #now(): number {
    return (this.#d.now ?? Date.now)();
  }
}
