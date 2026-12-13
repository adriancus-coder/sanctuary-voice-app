/**
 * The listener's help, as the team sees it: what the guide on the phone found
 * (the issue, the steps tried, whether it was solved), and the conversation
 * between the phone and the team when it was not.
 *
 * Memory only, like the translated text: a church's threads are dropped when
 * its service stops, and a thread nobody touched for THREAD_TTL_MS is dropped
 * too. A listener has no account, so everything a phone may send is capped
 * here: how often it may write, how much the whole church may write, and how
 * often a description may be sorted by the AI (each costs a model call).
 */
import { HELP_ACTIONS, type HelpIssue, type HelpStep } from '../../lib/help.ts';
import type { TextTranslator } from '../ai/text.ts';
import { newId } from '../ids.ts';

export interface HelpMessage {
  readonly id: string;
  readonly from: 'listener' | 'team';
  /** As written. */
  readonly text: string;
  /** The language it was written in, when known (a listener's chosen language). */
  readonly language: string | null;
  readonly atMs: number;
  /** The listener's words in the team's languages, filled in as a team member asks for them. */
  readonly translations: Record<string, string>;
}

export interface HelpThread {
  issue: HelpIssue | null;
  tried: HelpStep[];
  /** true: the guide fixed it; false: it did not; null: still going (or never reported). */
  solved: boolean | null;
  /** The person asked the team for help. */
  escalated: boolean;
  readonly messages: HelpMessage[];
  updatedAtMs: number;
}

/** What the listener list shows about a phone's help (no message text). */
export interface HelpSummary {
  readonly issue: HelpIssue | null;
  readonly tried: readonly HelpStep[];
  readonly solved: boolean | null;
  readonly escalated: boolean;
  readonly messages: number;
  /** When the listener last wrote; null if they have not. */
  readonly lastFromListenerAtMs: number | null;
}

/** One message as a team member reads it: in their language when it could be translated. */
export interface HelpMessageView {
  readonly id: string;
  readonly from: 'listener' | 'team';
  readonly text: string;
  /** The words as written, when `text` is a translation of them. */
  readonly original: string | null;
  readonly language: string | null;
  /** A listener's message that could not be translated into the team's language (shown as written). */
  readonly untranslated: boolean;
  readonly atMs: number;
}

export interface HelpThreadView {
  readonly issue: HelpIssue | null;
  readonly tried: readonly HelpStep[];
  readonly solved: boolean | null;
  readonly escalated: boolean;
  readonly messages: readonly HelpMessageView[];
}

export type ChatVerdict = 'ok' | 'slow' | 'busy';

export interface HelpLimits {
  /** Messages a phone may send in CHAT_WINDOW_MS. */
  readonly chatPerDevice: number;
  readonly chatWindowMs: number;
  /** The shortest gap between two messages from one phone. */
  readonly chatGapMs: number;
  /** Messages all phones of a church may send in an hour (each may be translated). */
  readonly chatPerChurchHour: number;
  /** Descriptions a phone may have sorted in TRIAGE_WINDOW_MS. */
  readonly triagePerDevice: number;
  readonly triageWindowMs: number;
  readonly triagePerChurchHour: number;
}

export const DEFAULT_HELP_LIMITS: HelpLimits = {
  chatPerDevice: 10,
  chatWindowMs: 5 * 60_000,
  chatGapMs: 2000,
  chatPerChurchHour: 300,
  triagePerDevice: 3,
  triageWindowMs: 10 * 60_000,
  triagePerChurchHour: 60,
};

/** A thread nobody touched for this long is dropped. */
export const THREAD_TTL_MS = 6 * 60 * 60_000;
/** The newest messages kept per phone. */
const KEEP_MESSAGES = 40;
/** Phones with a thread per church; past this the oldest is dropped. */
const KEEP_THREADS = 500;
const HOUR_MS = 60 * 60_000;

function baseOf(language: string): string {
  return language.toLowerCase().split('-')[0] ?? language;
}

/** Keeps the times inside a window and says whether one more fits. */
function fits(times: number[], now: number, windowMs: number, max: number): boolean {
  while (times.length > 0 && (times[0] ?? 0) <= now - windowMs) times.shift();
  return times.length < max;
}

export class HelpDesk {
  readonly #now: () => number;
  readonly #limits: HelpLimits;
  readonly #threads = new Map<string, Map<string, HelpThread>>();
  readonly #chatTimes = new Map<string, number[]>();
  readonly #triageTimes = new Map<string, number[]>();
  readonly #churchChat = new Map<string, number[]>();
  readonly #churchTriage = new Map<string, number[]>();
  readonly #translating = new Map<string, Promise<void>>();

  constructor(options: { now?: () => number; limits?: Partial<HelpLimits> } = {}) {
    this.#now = options.now ?? Date.now;
    this.#limits = { ...DEFAULT_HELP_LIMITS, ...options.limits };
  }

  #thread(churchId: string, device: string, create: true): HelpThread;
  #thread(churchId: string, device: string, create: false): HelpThread | undefined;
  #thread(churchId: string, device: string, create: boolean): HelpThread | undefined {
    let church = this.#threads.get(churchId);
    const now = this.#now();
    const found = church?.get(device);
    if (found && found.updatedAtMs > now - THREAD_TTL_MS) return found;
    if (found) church?.delete(device);
    if (!create) return undefined;
    if (!church) {
      church = new Map();
      this.#threads.set(churchId, church);
    }
    if (church.size >= KEEP_THREADS) {
      const oldest = church.keys().next().value;
      if (oldest !== undefined) church.delete(oldest);
    }
    const thread: HelpThread = { issue: null, tried: [], solved: null, escalated: false, messages: [], updatedAtMs: now };
    church.set(device, thread);
    return thread;
  }

  #touch(churchId: string, device: string, thread: HelpThread): void {
    thread.updatedAtMs = this.#now();
    // Most recently touched last, so the oldest is the first to go.
    const church = this.#threads.get(churchId);
    church?.delete(device);
    church?.set(device, thread);
  }

  /** What the guide on the phone found. A new issue starts a new record of steps. */
  report(churchId: string, device: string, r: { issue: HelpIssue | null; tried: readonly HelpStep[]; solved: boolean | null; escalated: boolean }): void {
    const thread = this.#thread(churchId, device, true);
    thread.issue = r.issue;
    // Only what the person did is worth the team's attention; the explanations they read are not.
    thread.tried = r.tried.filter((s) => HELP_ACTIONS.has(s)).slice(0, 12);
    thread.solved = r.solved;
    thread.escalated = thread.escalated || r.escalated;
    this.#touch(churchId, device, thread);
  }

  /** Whether a phone may send a message now; counts it when it may. */
  allowChat(churchId: string, device: string): ChatVerdict {
    const now = this.#now();
    const key = `${churchId}:${device}`;
    const times = this.#chatTimes.get(key) ?? [];
    const last = times[times.length - 1];
    if (last !== undefined && now - last < this.#limits.chatGapMs) return 'slow';
    if (!fits(times, now, this.#limits.chatWindowMs, this.#limits.chatPerDevice)) return 'slow';
    const church = this.#churchChat.get(churchId) ?? [];
    if (!fits(church, now, HOUR_MS, this.#limits.chatPerChurchHour)) return 'busy';
    times.push(now);
    church.push(now);
    this.#chatTimes.set(key, times);
    this.#churchChat.set(churchId, church);
    return 'ok';
  }

  /** Whether a description may be sorted by the AI now; counts it when it may. */
  allowTriage(churchId: string, device: string): boolean {
    const now = this.#now();
    const key = `${churchId}:${device}`;
    const times = this.#triageTimes.get(key) ?? [];
    if (!fits(times, now, this.#limits.triageWindowMs, this.#limits.triagePerDevice)) return false;
    const church = this.#churchTriage.get(churchId) ?? [];
    if (!fits(church, now, HOUR_MS, this.#limits.triagePerChurchHour)) return false;
    times.push(now);
    church.push(now);
    this.#triageTimes.set(key, times);
    this.#churchTriage.set(churchId, church);
    return true;
  }

  /** A message from the phone; writing to the team is asking for help. */
  addListenerMessage(churchId: string, device: string, text: string, language: string | null): HelpMessage {
    const thread = this.#thread(churchId, device, true);
    const message: HelpMessage = { id: newId('help'), from: 'listener', text, language, atMs: this.#now(), translations: {} };
    thread.messages.push(message);
    thread.escalated = true;
    if (thread.solved === true) thread.solved = null; // writing again: not solved after all
    if (thread.messages.length > KEEP_MESSAGES) thread.messages.splice(0, thread.messages.length - KEEP_MESSAGES);
    this.#touch(churchId, device, thread);
    return message;
  }

  /** A message the team typed to the phone (sent there already translated). */
  addTeamMessage(churchId: string, device: string, text: string): HelpMessage {
    const thread = this.#thread(churchId, device, true);
    const message: HelpMessage = { id: newId('help'), from: 'team', text, language: null, atMs: this.#now(), translations: {} };
    thread.messages.push(message);
    if (thread.messages.length > KEEP_MESSAGES) thread.messages.splice(0, thread.messages.length - KEEP_MESSAGES);
    this.#touch(churchId, device, thread);
    return message;
  }

  summary(churchId: string, device: string): HelpSummary | null {
    const thread = this.#thread(churchId, device, false);
    if (!thread) return null;
    const fromListener = thread.messages.filter((m) => m.from === 'listener');
    return {
      issue: thread.issue,
      tried: thread.tried,
      solved: thread.solved,
      escalated: thread.escalated,
      messages: thread.messages.length,
      lastFromListenerAtMs: fromListener[fromListener.length - 1]?.atMs ?? null,
    };
  }

  /**
   * The thread in a team member's language. The listener's messages not yet in
   * that language are translated now (once per message and language, shared by
   * team members asking at the same time); one that cannot be is shown as written.
   */
  async view(churchId: string, device: string, teamLanguage: string, translator: TextTranslator | null): Promise<HelpThreadView | null> {
    const thread = this.#thread(churchId, device, false);
    if (!thread) return null;
    const lang = baseOf(teamLanguage);
    const needed = thread.messages.filter((m) => m.from === 'listener' && m.translations[lang] === undefined && (m.language === null || baseOf(m.language) !== lang));
    if (translator !== null && needed.length > 0) {
      await Promise.all(
        needed.map((m) => {
          const key = `${m.id}:${lang}`;
          let work = this.#translating.get(key);
          if (!work) {
            work = translator
              .translate({ text: m.text, targets: [lang], kind: 'chat', ...(m.language !== null ? { source: m.language } : {}) })
              .then((out) => {
                const translated = out[lang];
                if (translated !== undefined) m.translations[lang] = translated;
              })
              .catch(() => undefined) // shown as written; asked again on the next look
              .finally(() => this.#translating.delete(key));
            this.#translating.set(key, work);
          }
          return work;
        }),
      );
    }
    return {
      issue: thread.issue,
      tried: thread.tried,
      solved: thread.solved,
      escalated: thread.escalated,
      messages: thread.messages.map((m) => {
        if (m.from === 'team') return { id: m.id, from: m.from, text: m.text, original: null, language: m.language, untranslated: false, atMs: m.atMs };
        const sameLanguage = m.language !== null && baseOf(m.language) === lang;
        const translated = m.translations[lang];
        return {
          id: m.id,
          from: m.from,
          text: translated ?? m.text,
          original: translated !== undefined && translated !== m.text ? m.text : null,
          language: m.language,
          untranslated: !sameLanguage && translated === undefined,
          atMs: m.atMs,
        };
      }),
    };
  }

  /** The team marked the phone's problem resolved. */
  resolve(churchId: string, device: string): void {
    const thread = this.#thread(churchId, device, false);
    if (thread) thread.solved = true;
  }

  /** The service stopped: its conversations go with it. */
  clearChurch(churchId: string): void {
    this.#threads.delete(churchId);
  }
}
