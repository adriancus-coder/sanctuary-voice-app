/**
 * The listener's connection to the app's own realtime channel (not LiveKit): it
 * carries service state, translated/source text, song cues, quick-signal banners
 * and operator messages, and it is what registers this phone as a consumer so its
 * language's engine session runs. It reconnects by itself with backoff, and after
 * repeated breaks it reports that the connection is weak. A socket that stops
 * answering pings (half-open, e.g. a phone that left the Wi-Fi) is dropped after
 * PONG_TIMEOUT_MS and reconnected, since the browser may not notice for minutes.
 *
 * The message shapes mirror the server's (src/server/live/realtime.ts); the
 * channel is small, so the type is duplicated here rather than importing server
 * code into the browser build.
 */
import type { EventLanguage } from './api.ts';
import type { HelpIssue, HelpStep } from '../../../src/lib/help.ts';

export interface LanguageState {
  readonly language: string;
  /** The preset voice of this stream; null for the default (the speaker's own voice). */
  readonly voice: string | null;
  readonly consumers: number;
  readonly active: boolean;
  readonly connected: boolean;
  readonly muted: boolean;
  readonly lagMs: number;
  readonly latencyMs: number | null;
  readonly speed: number;
  readonly droppedMs: number;
  /** Failed attempts to open the language since it last ran (it is retried by itself). */
  readonly startFailures?: number;
  /** The engine has been failing to reconnect for a while (it keeps trying). */
  readonly reconnectFailing?: boolean;
  /** Waiting for a free place under the church's cap on streams running at once. */
  readonly capped?: boolean;
}
/**
 * The state of the stream a device hears: its language in its voice. A language
 * may run in several voices; without an exact match, any stream of the language
 * (the default voice first) says enough about it.
 */
export function streamOf(service: ServiceSnapshot | null | undefined, language: string | null, voice: string | null = null): LanguageState | undefined {
  if (!service || language === null) return undefined;
  const ofLanguage = service.languages.filter((l) => l.language === language);
  return ofLanguage.find((l) => l.voice === voice) ?? ofLanguage.find((l) => l.voice === null) ?? ofLanguage[0];
}

export interface ServiceSnapshot {
  readonly churchId: string;
  readonly running: boolean;
  readonly startedAtMs: number | null;
  readonly source: string | null;
  readonly languages: readonly LanguageState[];
  /** The speech translation paused while a song is on the worship app's screen (absent from an older server). */
  readonly songPause?: { readonly song: boolean; readonly paused: boolean };
  /** The mixer's own sound is in the room as its own track (only while a song is on; absent from an older server). */
  readonly songOriginal?: boolean;
}
export type ListenerStatus = 'opened' | 'listening' | 'listening-reading' | 'reading' | 'away';
export interface ListenerHealth {
  readonly status: ListenerStatus;
  readonly weak: boolean;
  readonly audioOk: boolean | null;
  readonly lowBandwidth: boolean;
  readonly device: string | null;
  readonly app: string | null;
  /** Only from the installed app; null for a browser. */
  readonly headphones: boolean | null;
  readonly heldForHeadphones: boolean;
}
export interface Delivery {
  readonly transitMs: number;
  readonly bufferMs: number | null;
  readonly totalMs: number;
  readonly atMs: number;
}
export interface ListenerInfo {
  readonly connId: string;
  readonly deviceCode: string;
  readonly role: 'operator' | 'listener' | 'line-out' | 'worship';
  readonly language: string | null;
  readonly voice: string | null;
  readonly name: string | null;
  readonly connectedAtMs: number;
  readonly problem: boolean;
  readonly diag: Record<string, unknown> | null;
  readonly health: ListenerHealth;
  readonly delivery: Delivery | null;
  readonly tone: { readonly played: boolean; readonly atMs: number } | null;
  /** What the phone's guided help found (absent from an older server; null if never opened). */
  readonly help?: HelpSummary | null;
}

/** The listener list's view of a phone's help (see the server's help-desk.ts). */
export interface HelpSummary {
  readonly issue: HelpIssue | null;
  readonly tried: readonly HelpStep[];
  readonly solved: boolean | null;
  readonly escalated: boolean;
  readonly messages: number;
  readonly lastFromListenerAtMs: number | null;
}

export type ServerMessage =
  | { readonly t: 'hello'; readonly deviceCode: string; readonly language: string | null }
  | { readonly t: 'state'; readonly service: ServiceSnapshot }
  | { readonly t: 'text'; readonly language: string; readonly text: string; readonly final: boolean; readonly entry: number }
  | { readonly t: 'source-text'; readonly text: string; readonly final: boolean; readonly entry: number }
  | { readonly t: 'signal'; readonly id: string; readonly text: string; readonly audioUrl: string | null; readonly leavesInMs: number }
  | { readonly t: 'signal-audio'; readonly id: string; readonly audioUrl: string }
  | { readonly t: 'signal-cancel'; readonly id: string }
  | { readonly t: 'message'; readonly text: string | null; readonly preset: string | null }
  | { readonly t: 'command'; readonly command: string; readonly data?: Record<string, unknown> }
  | { readonly t: 'song'; readonly hash: string; readonly title: string; readonly section: string; readonly text: string; readonly nextLabel: string | null; readonly nextLine: string | null; readonly audioUrl: string | null; readonly translated?: boolean }
  | { readonly t: 'song-clear' }
  /** DEMO-CHURCH: the translation was stopped by the demo's daily limit or its end. */
  | { readonly t: 'demo-stop'; readonly reason: 'limit' | 'ended'; readonly minutes: number | null }
  /** The church's event languages changed (one was added mid-service). */
  | { readonly t: 'languages'; readonly languages: readonly EventLanguage[] }
  | { readonly t: 'listeners'; readonly listeners: readonly ListenerInfo[] }
  | { readonly t: 'pong'; readonly c: number; readonly s: number }
  | { readonly t: 'mark'; readonly seq: number; readonly atMs: number }
  /** The server's answer to a chat message this phone sent. */
  | { readonly t: 'chat-ack'; readonly id: string; readonly ok: boolean; readonly reason?: 'slow' | 'busy' }
  /** The issue a description was sorted into; null when it could not be. */
  | { readonly t: 'triage'; readonly issue: HelpIssue | null };

/** No answer to a ping within this long: the socket is treated as dead. */
export const PONG_TIMEOUT_MS = 10_000;

export interface RealtimeHandlers {
  onMessage(message: ServerMessage): void;
  onConnectedChange?(connected: boolean): void;
  onWeakConnection?(): void;
}

export class RealtimeClient {
  #path: string;
  readonly #handlers: RealtimeHandlers;
  #socket: WebSocket | null = null;
  #closed = false;
  #attempt = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  /** Runs out when a ping goes unanswered; any pong clears it. */
  #pongTimer: ReturnType<typeof setTimeout> | null = null;
  /** Recent clock samples (round trip, server-minus-phone offset); the quickest trip is the truest. */
  #clock: { rtt: number; offset: number }[] = [];

  readonly #pongTimeoutMs: number;

  constructor(path: string, handlers: RealtimeHandlers, options: { pongTimeoutMs?: number } = {}) {
    this.#path = path;
    this.#handlers = handlers;
    this.#pongTimeoutMs = options.pongTimeoutMs ?? PONG_TIMEOUT_MS;
  }

  start(): void {
    this.#closed = false;
    this.#open();
  }

  #open(): void {
    const url = new URL(this.#path, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url.toString());
    this.#socket = socket;
    socket.addEventListener('open', () => {
      this.#attempt = 0;
      this.#handlers.onConnectedChange?.(true);
      this.#startClock();
    });
    socket.addEventListener('message', (ev: MessageEvent<string>) => {
      if (this.#socket !== socket) return;
      try {
        const message = JSON.parse(ev.data) as ServerMessage;
        if (message.t === 'pong') this.#onPong(message.c, message.s);
        else this.#handlers.onMessage(message);
      } catch {
        /* ignore a malformed frame */
      }
    });
    socket.addEventListener('close', () => {
      // A socket already dropped for not answering has been handled.
      if (this.#socket !== socket) return;
      this.#lost();
    });
    // Once only: closing a socket that is still connecting reports another
    // error (Node's WebSocket does so at once), which would call this again without end.
    socket.addEventListener(
      'error',
      () => {
        socket.close();
      },
      { once: true },
    );
  }

  #lost(): void {
    this.#socket = null;
    this.#stopClock();
    this.#handlers.onConnectedChange?.(false);
    if (!this.#closed) this.#scheduleReconnect();
  }

  /** The socket stopped answering: stop waiting for the browser to notice and reconnect now. */
  #dropDeadSocket(): void {
    const socket = this.#socket;
    if (!socket) return;
    this.#lost();
    try {
      socket.close();
    } catch {
      /* already closing */
    }
  }

  #scheduleReconnect(): void {
    this.#attempt += 1;
    if (this.#attempt >= 4) this.#handlers.onWeakConnection?.();
    const delay = Math.min(1000 * 2 ** (this.#attempt - 1), 15_000);
    this.#reconnectTimer = setTimeout(() => {
      if (!this.#closed) this.#open();
    }, delay);
  }

  // ── Clock alignment ────────────────────────────────────────────────────
  // The server stamps audio with its own clock; to say how long that audio took
  // to get here, this phone needs to know the difference between the two clocks.
  // A few quick pings at the start, then one every 15 s.
  #startClock(): void {
    this.#stopClock();
    this.#clock = [];
    const socket = this.#socket;
    const ping = (): void => {
      // The two early pings are plain timeouts: never let them arm the timer for a later socket.
      if (this.#socket !== socket || socket?.readyState !== WebSocket.OPEN) return;
      this.send({ t: 'ping', c: Date.now() });
      this.#pongTimer ??= setTimeout(() => {
        this.#pongTimer = null;
        this.#dropDeadSocket();
      }, this.#pongTimeoutMs);
    };
    ping();
    setTimeout(ping, 700);
    setTimeout(ping, 1500);
    this.#pingTimer = setInterval(ping, 15_000);
  }

  #stopClock(): void {
    if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
    this.#pingTimer = null;
    this.#clearPongTimer();
  }

  #clearPongTimer(): void {
    if (this.#pongTimer !== null) clearTimeout(this.#pongTimer);
    this.#pongTimer = null;
  }

  #onPong(sentAt: number, serverAt: number): void {
    this.#clearPongTimer();
    const now = Date.now();
    const rtt = now - sentAt;
    if (rtt < 0 || rtt > 10_000) return;
    this.#clock.push({ rtt, offset: serverAt - (sentAt + rtt / 2) });
    if (this.#clock.length > 8) this.#clock.shift();
  }

  /** The server's clock right now, or null before the clocks are aligned. */
  serverNow(): number | null {
    let best: { rtt: number; offset: number } | null = null;
    for (const sample of this.#clock) if (best === null || sample.rtt < best.rtt) best = sample;
    return best === null ? null : Date.now() + best.offset;
  }

  send(message: Record<string, unknown>): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Switch the language this phone consumes (also changes which text it receives). */
  subscribe(language: string): void {
    this.send({ t: 'subscribe', language });
  }

  /**
   * Switch the voice this phone hears its language in (null = the speaker's own
   * voice). The address is updated too, so a reconnect keeps the new voice.
   */
  setVoice(language: string, voice: string | null): void {
    const url = new URL(this.#path, location.href);
    if (voice === null) url.searchParams.delete('voice');
    else url.searchParams.set('voice', voice);
    this.#path = `${url.pathname}${url.search}`;
    this.send({ t: 'subscribe', language, voice });
  }

  reportProblem(state: Record<string, unknown>): void {
    this.send({ t: 'problem', state });
  }

  /** The phone's current state, for the team's listeners panel. */
  reportState(state: Record<string, unknown>): void {
    this.send({ t: 'diag', state });
  }

  close(): void {
    this.#closed = true;
    if (this.#reconnectTimer !== null) clearTimeout(this.#reconnectTimer);
    this.#stopClock();
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      socket.close();
      this.#handlers.onConnectedChange?.(false);
    }
  }
}
