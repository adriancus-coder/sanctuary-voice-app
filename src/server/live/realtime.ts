/**
 * The app's own realtime channel — NOT LiveKit. App state, translated text,
 * source text, quick-signal banners, operator-to-listener commands and listener
 * diagnostics all travel here, over a WebSocket, leaving LiveKit to carry only
 * audio. Keeping them apart means a text or command update never waits on media
 * and the diagnostics path works even when a listener's audio does not.
 *
 * `RealtimeHub` is transport-agnostic: a connection is anything with an id, a
 * church, a role, an optional chosen language and a `send`. The Fastify
 * WebSocket route adapts a socket to this shape; tests use plain capturing
 * objects. The hub routes messages by church and language and counts listeners.
 */
import type { ServiceSnapshot } from './service.ts';

export type ConnRole = 'operator' | 'listener' | 'line-out' | 'worship';

/** A connected listener/line-out/worship device, as the operator panel sees it. */
export interface ListenerInfo {
  readonly connId: string;
  readonly deviceCode: string;
  readonly role: ConnRole;
  readonly language: string | null;
  readonly name: string | null;
  readonly connectedAtMs: number;
  readonly problem: boolean;
  readonly diag: Record<string, unknown> | null;
  /** The last remote test tone: whether the phone says it played, and when. */
  readonly tone: { readonly played: boolean; readonly atMs: number } | null;
}

export type ServerMessage =
  | { readonly t: 'hello'; readonly deviceCode: string; readonly language: string | null }
  | { readonly t: 'state'; readonly service: ServiceSnapshot }
  | { readonly t: 'text'; readonly language: string; readonly text: string; readonly final: boolean }
  | { readonly t: 'source-text'; readonly text: string; readonly final: boolean }
  | { readonly t: 'signal'; readonly id: string; readonly text: string; readonly audioUrl: string | null; readonly leavesInMs: number }
  | { readonly t: 'signal-cancel'; readonly id: string }
  /** A message from the team: typed text (already in the listener's language) or a built-in one the phone words itself. */
  | { readonly t: 'message'; readonly text: string | null; readonly preset: string | null }
  | { readonly t: 'command'; readonly command: string; readonly data?: Record<string, unknown> }
  | { readonly t: 'song'; readonly title: string; readonly section: string; readonly text: string; readonly nextLabel: string | null }
  | { readonly t: 'song-clear' }
  // Operator-facing (listeners ignore these):
  | { readonly t: 'listeners'; readonly listeners: readonly ListenerInfo[] }
  | { readonly t: 'mark'; readonly seq: number; readonly atMs: number };

export type ClientMessage =
  | { readonly t: 'subscribe'; readonly language: string }
  | { readonly t: 'diag'; readonly state: Record<string, unknown> }
  | { readonly t: 'played'; readonly seq: number; readonly atMs: number }
  | { readonly t: 'problem'; readonly state: Record<string, unknown> }
  | { readonly t: 'tone'; readonly played: boolean }
  | { readonly t: 'ping' };

export interface Conn {
  readonly id: string;
  readonly churchId: string;
  readonly role: ConnRole;
  readonly deviceCode: string;
  language: string | null;
  name: string | null;
  readonly connectedAtMs: number;
  /** Last diagnostics this device reported, and whether it raised a problem. */
  diag: Record<string, unknown> | null;
  problem: boolean;
  tone: { played: boolean; atMs: number } | null;
  send(message: ServerMessage): void;
}

export class RealtimeHub {
  readonly #byChurch = new Map<string, Map<string, Conn>>();

  add(conn: Conn): void {
    let group = this.#byChurch.get(conn.churchId);
    if (!group) {
      group = new Map();
      this.#byChurch.set(conn.churchId, group);
    }
    group.set(conn.id, conn);
  }

  remove(churchId: string, id: string): void {
    const group = this.#byChurch.get(churchId);
    group?.delete(id);
    if (group?.size === 0) this.#byChurch.delete(churchId);
  }

  #group(churchId: string): Iterable<Conn> {
    return this.#byChurch.get(churchId)?.values() ?? [];
  }

  broadcastState(churchId: string, service: ServiceSnapshot): void {
    for (const c of this.#group(churchId)) c.send({ t: 'state', service });
  }

  /** Translation text goes to listeners on that language, plus every operator view. */
  sendText(churchId: string, language: string, text: string, final: boolean): void {
    for (const c of this.#group(churchId)) {
      if (c.role === 'operator' || c.language === language) c.send({ t: 'text', language, text, final });
    }
  }

  sendSourceText(churchId: string, text: string, final: boolean): void {
    for (const c of this.#group(churchId)) c.send({ t: 'source-text', text, final });
  }

  toChurch(churchId: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) c.send(message);
  }

  toLanguage(churchId: string, language: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) if (c.language === language) c.send(message);
  }

  /** A single listener device (there may briefly be more than one tab). */
  toDevice(churchId: string, deviceCode: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) if (c.deviceCode === deviceCode) c.send(message);
  }

  /** Exactly one connection. */
  toConn(churchId: string, connId: string, message: ServerMessage): void {
    this.#find(churchId, connId)?.send(message);
  }

  countListeners(churchId: string, language?: string): number {
    let n = 0;
    for (const c of this.#group(churchId)) {
      if (c.role !== 'listener') continue;
      if (language === undefined || c.language === language) n++;
    }
    return n;
  }

  /** The listener/line-out/worship devices connected to a church, for the operator panel. */
  listeners(churchId: string): ListenerInfo[] {
    const out: ListenerInfo[] = [];
    for (const c of this.#group(churchId)) {
      if (c.role === 'operator') continue;
      out.push({ connId: c.id, deviceCode: c.deviceCode, role: c.role, language: c.language, name: c.name, connectedAtMs: c.connectedAtMs, problem: c.problem, diag: c.diag, tone: c.tone });
    }
    return out;
  }

  /** Pushes the current listener list to every operator in the church. */
  broadcastListeners(churchId: string): void {
    const listeners = this.listeners(churchId);
    for (const c of this.#group(churchId)) if (c.role === 'operator') c.send({ t: 'listeners', listeners });
  }

  #find(churchId: string, connId: string): Conn | undefined {
    return this.#byChurch.get(churchId)?.get(connId);
  }

  /** Records a device's reported diagnostics; `problem` true also raises its flag. */
  recordDiag(churchId: string, connId: string, diag: Record<string, unknown>, problem: boolean): void {
    const conn = this.#find(churchId, connId);
    if (!conn) return;
    conn.diag = diag;
    if (problem) conn.problem = true;
  }

  /** Clears the problem flag on every connection of a device (operator "mark resolved"). */
  resolveProblem(churchId: string, deviceCode: string): void {
    for (const c of this.#group(churchId)) if (c.deviceCode === deviceCode) c.problem = false;
  }

  setName(churchId: string, connId: string, name: string | null): void {
    const conn = this.#find(churchId, connId);
    if (conn) conn.name = name;
  }

  listChurches(): string[] {
    return [...this.#byChurch.keys()];
  }
}
