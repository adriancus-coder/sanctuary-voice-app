/**
 * The listener's connection to the app's own realtime channel (not LiveKit): it
 * carries service state, translated/source text, song cues, quick-signal banners
 * and operator messages, and it is what registers this phone as a consumer so its
 * language's engine session runs. It reconnects by itself with backoff, and after
 * repeated breaks it reports that the connection is weak.
 *
 * The message shapes mirror the server's (src/server/live/realtime.ts); the
 * channel is small, so the type is duplicated here rather than importing server
 * code into the browser build.
 */
export interface LanguageState {
  readonly language: string;
  readonly consumers: number;
  readonly active: boolean;
  readonly connected: boolean;
  readonly muted: boolean;
  readonly lagMs: number;
  readonly speed: number;
  readonly droppedMs: number;
}
export interface ServiceSnapshot {
  readonly churchId: string;
  readonly running: boolean;
  readonly source: string | null;
  readonly languages: readonly LanguageState[];
}
export interface ListenerInfo {
  readonly connId: string;
  readonly deviceCode: string;
  readonly role: 'operator' | 'listener' | 'line-out' | 'worship';
  readonly language: string | null;
  readonly name: string | null;
  readonly connectedAtMs: number;
  readonly problem: boolean;
  readonly diag: Record<string, unknown> | null;
  readonly tone: { readonly played: boolean; readonly atMs: number } | null;
}

export type ServerMessage =
  | { readonly t: 'hello'; readonly deviceCode: string; readonly language: string | null }
  | { readonly t: 'state'; readonly service: ServiceSnapshot }
  | { readonly t: 'text'; readonly language: string; readonly text: string; readonly final: boolean }
  | { readonly t: 'source-text'; readonly text: string; readonly final: boolean }
  | { readonly t: 'signal'; readonly id: string; readonly text: string; readonly audioUrl: string | null; readonly leavesInMs: number }
  | { readonly t: 'signal-cancel'; readonly id: string }
  | { readonly t: 'message'; readonly text: string | null; readonly preset: string | null }
  | { readonly t: 'command'; readonly command: string; readonly data?: Record<string, unknown> }
  | { readonly t: 'song'; readonly title: string; readonly section: string; readonly text: string; readonly nextLabel: string | null }
  | { readonly t: 'song-clear' }
  | { readonly t: 'listeners'; readonly listeners: readonly ListenerInfo[] }
  | { readonly t: 'mark'; readonly seq: number; readonly atMs: number };

export interface RealtimeHandlers {
  onMessage(message: ServerMessage): void;
  onConnectedChange?(connected: boolean): void;
  onWeakConnection?(): void;
}

export class RealtimeClient {
  readonly #path: string;
  readonly #handlers: RealtimeHandlers;
  #socket: WebSocket | null = null;
  #closed = false;
  #attempt = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(path: string, handlers: RealtimeHandlers) {
    this.#path = path;
    this.#handlers = handlers;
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
    });
    socket.addEventListener('message', (ev: MessageEvent<string>) => {
      try {
        this.#handlers.onMessage(JSON.parse(ev.data) as ServerMessage);
      } catch {
        /* ignore a malformed frame */
      }
    });
    socket.addEventListener('close', () => {
      this.#handlers.onConnectedChange?.(false);
      if (!this.#closed) this.#scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      socket.close();
    });
  }

  #scheduleReconnect(): void {
    this.#attempt += 1;
    if (this.#attempt >= 4) this.#handlers.onWeakConnection?.();
    const delay = Math.min(1000 * 2 ** (this.#attempt - 1), 15_000);
    this.#reconnectTimer = setTimeout(() => {
      if (!this.#closed) this.#open();
    }, delay);
  }

  send(message: Record<string, unknown>): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Switch the language this phone consumes (also changes which text it receives). */
  subscribe(language: string): void {
    this.send({ t: 'subscribe', language });
  }

  reportProblem(state: Record<string, unknown>): void {
    this.send({ t: 'problem', state });
  }

  close(): void {
    this.#closed = true;
    if (this.#reconnectTimer !== null) clearTimeout(this.#reconnectTimer);
    this.#socket?.close();
    this.#socket = null;
  }
}
