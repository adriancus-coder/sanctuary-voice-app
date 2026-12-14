/**
 * The running service as the team app holds it, whichever tab is open: the
 * operator's microphone and its sending to the room, the live connection that
 * brings the service state and the listeners, the screen-awake lock and the
 * browser's leave confirmation. The Live tab and the slim bar on the other tabs
 * only show it; moving between tabs never creates or disposes any of it. It
 * ends when the operator signs out or the page itself goes away.
 *
 * The microphone is sent from one tab of a browser only. The operator's room
 * identity is their account, so a second tab sending as well would push the
 * first out of the room and the two would keep taking turns. A Web Lock decides
 * which tab sends; when that tab closes, the next one waiting takes over.
 *
 * Everything that touches the browser comes in through `LiveSessionDeps`, so
 * the rules here run under `node --test` with fakes.
 */
import { computed, effect, signal, type Signal } from '@preact/signals';
import type { EventLanguage } from './api.ts';
import type { ListenerInfo, ServerMessage, ServiceSnapshot } from '../listener/realtime.ts';
import type { OperatorMic } from './mic.ts';

/** What the session needs of the microphone (OperatorMic in the app). */
export type SessionMic = Pick<OperatorMic, 'permission' | 'sending' | 'level' | 'hasSignal' | 'enable' | 'publish' | 'unpublish' | 'dispose'>;

export interface ChannelLike {
  start(): void;
  close(): void;
}

export interface WakeLockLike {
  request(type: 'screen'): Promise<{ release(): Promise<void> }>;
}

/** The pieces of `window` and `document` the session listens to. */
export interface PageLike {
  addEventListener(type: 'beforeunload', listener: (event: Event) => void): void;
  removeEventListener(type: 'beforeunload', listener: (event: Event) => void): void;
  readonly document: {
    readonly visibilityState: string;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
  /** Absent where the browser has no Screen Wake Lock. */
  readonly wakeLock?: WakeLockLike | undefined;
}

export interface LiveSessionDeps<M extends SessionMic = SessionMic> {
  createMic(): M;
  /** The operator turned the microphone on here before (a reload resumes it). */
  micWasEnabled(): boolean;
  openChannel(handlers: { onMessage: (message: ServerMessage) => void; onConnectedChange: (connected: boolean) => void }): ChannelLike;
  loadState(): Promise<ServiceSnapshot>;
  loadLanguages(): Promise<readonly EventLanguage[]>;
  /**
   * Waits for this tab's turn to send the microphone, calls `granted`, and holds
   * the turn until `signal` aborts. Without Web Locks, grants at once.
   */
  holdMicTurn(granted: () => void, signal: AbortSignal): void;
  page: PageLike;
  now(): number;
}

/** How often "running for N minutes" is brought up to date. */
const CLOCK_MS = 15_000;

/**
 * The browser's own "Leave site?" question: `preventDefault()` is the current
 * way; `returnValue` is set as well for older browsers. The browser shows its
 * own wording and only after the person has interacted with the page.
 */
export function askBeforeLeaving(event: Event): void {
  event.preventDefault();
  (event as unknown as { returnValue: unknown }).returnValue = true;
}

export class LiveSession<M extends SessionMic = SessionMic> {
  readonly service = signal<ServiceSnapshot | null>(null);
  readonly roster = signal<readonly ListenerInfo[]>([]);
  readonly languages = signal<readonly EventLanguage[]>([]);
  /** The live connection is down: what is on screen may be stale. */
  readonly linkLost = signal(false);
  /** Brought forward every CLOCK_MS while the service runs. */
  readonly now: Signal<number>;
  readonly running = computed(() => this.service.value?.running === true);
  /** This tab is the one that sends the microphone. */
  readonly micTurn = signal(false);
  /** The browser holds the screen awake right now. */
  readonly screenAwake = signal(false);
  readonly mic: M;

  readonly #deps: LiveSessionDeps<M>;
  readonly #channel: ChannelLike;
  readonly #turn = new AbortController();
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  constructor(deps: LiveSessionDeps<M>) {
    this.#deps = deps;
    this.now = signal(deps.now());
    this.mic = deps.createMic();

    void deps
      .loadState()
      .then((state) => {
        if (!this.#disposed) this.service.value = state;
      })
      .catch(() => undefined);
    this.#reloadLanguages();

    this.#channel = deps.openChannel({
      onMessage: (message) => {
        if (message.t === 'state') this.service.value = message.service;
        else if (message.t === 'listeners') this.roster.value = message.listeners;
        // Someone on the team added a language: show the same list here.
        else if (message.t === 'languages') this.#reloadLanguages();
      },
      onConnectedChange: (connected) => {
        this.linkLost.value = !connected;
      },
    });
    this.#channel.start();

    deps.holdMicTurn(() => {
      if (this.#disposed) return;
      this.micTurn.value = true;
      // After a reload, the microphone comes back on if it was on before.
      if (deps.micWasEnabled()) void this.mic.enable();
    }, this.#turn.signal);

    // The microphone is sent exactly while the service runs, from the tab whose turn it is.
    this.#cleanups.push(
      effect(() => {
        const running = this.running.value;
        const ready = this.micTurn.value && this.mic.permission.value === 'granted';
        const sending = this.mic.sending.peek();
        if (running && ready && sending === 'idle') void this.mic.publish();
        if (!running && sending !== 'idle') void this.mic.unpublish();
      }),
    );

    // For as long as it runs: the clock, the screen kept awake, and the leave question.
    this.#cleanups.push(
      effect(() => {
        if (!this.running.value) return undefined;
        return this.#whileRunning();
      }),
    );
  }

  /** The service state as an action returned it (start, stop). */
  setService(state: ServiceSnapshot): void {
    this.now.value = this.#deps.now();
    this.service.value = state;
  }

  setLanguages(languages: readonly EventLanguage[]): void {
    this.languages.value = languages;
  }

  /** Signing out now would stop the translation: this device is sending (or trying to send) the microphone. */
  get stopsTranslationOnLeave(): boolean {
    return this.running.value && this.mic.sending.value !== 'idle';
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0)) cleanup();
    this.#turn.abort();
    this.#channel.close();
    this.mic.dispose();
  }

  #reloadLanguages(): void {
    void this.#deps
      .loadLanguages()
      .then((languages) => {
        if (!this.#disposed) this.languages.value = languages;
      })
      .catch(() => undefined);
  }

  #whileRunning(): () => void {
    const { page } = this.#deps;
    const timer = setInterval(() => {
      this.now.value = this.#deps.now();
    }, CLOCK_MS);

    // The browser lets go of the lock whenever the page is hidden; take it again when it is visible.
    let lock: { release(): Promise<void> } | null = null;
    let ended = false;
    const hold = (): void => {
      if (ended || page.document.visibilityState !== 'visible' || !page.wakeLock) return;
      void page.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (ended) {
            void sentinel.release().catch(() => undefined);
            return;
          }
          lock = sentinel;
          this.screenAwake.value = true;
        })
        .catch(() => {
          this.screenAwake.value = false;
        });
    };
    const onVisibility = (): void => {
      if (page.document.visibilityState !== 'visible') this.screenAwake.value = false;
      hold();
    };
    hold();
    page.document.addEventListener('visibilitychange', onVisibility);

    // Only while the service runs, so the page can still be kept in the back/forward cache otherwise.
    page.addEventListener('beforeunload', askBeforeLeaving);

    return () => {
      ended = true;
      clearInterval(timer);
      page.document.removeEventListener('visibilitychange', onVisibility);
      page.removeEventListener('beforeunload', askBeforeLeaving);
      this.screenAwake.value = false;
      void lock?.release().catch(() => undefined);
    };
  }
}
