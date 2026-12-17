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
import { deriveHealth, type ListenerHealth } from './listener-health.ts';
import type { Delivery } from './delay.ts';
import type { HelpSummary } from './help-desk.ts';
import type { HelpIssue, HelpStep } from '../../lib/help.ts';

export type ConnRole = 'operator' | 'listener' | 'line-out' | 'worship';

/** A connected listener/line-out/worship device, as the operator panel sees it. */
export interface ListenerInfo {
  readonly connId: string;
  readonly deviceCode: string;
  readonly role: ConnRole;
  readonly language: string | null;
  /** The preset voice this device chose; null for the default (the speaker's own voice). */
  readonly voice: string | null;
  readonly name: string | null;
  readonly connectedAtMs: number;
  readonly problem: boolean;
  readonly diag: Record<string, unknown> | null;
  /** What the phone's reports amount to: a state, audio health, the device. */
  readonly health: ListenerHealth;
  /** The latest measured delivery delay (server → played on the phone); null until measured. */
  readonly delivery: Delivery | null;
  /** The last remote test tone: whether the phone says it played, and when. */
  readonly tone: { readonly played: boolean; readonly atMs: number } | null;
  /** What the phone's guided help found, and whether there is a conversation; null if never opened. */
  readonly help: HelpSummary | null;
}

/** One event language as the listener's choose-language screen shows it. */
export interface ListenerLanguage {
  readonly code: string;
  readonly nativeName: string;
  readonly listenLine: string;
  /** "Choose language" in this language: the choose screen's prompt is built from these. */
  readonly chooseLine: string;
  readonly dir: 'ltr' | 'rtl';
}

export type ServerMessage =
  | { readonly t: 'hello'; readonly deviceCode: string; readonly language: string | null }
  | { readonly t: 'state'; readonly service: ServiceSnapshot }
  | { readonly t: 'text'; readonly language: string; readonly text: string; readonly final: boolean; readonly entry: number }
  | { readonly t: 'source-text'; readonly text: string; readonly final: boolean; readonly entry: number }
  | { readonly t: 'signal'; readonly id: string; readonly text: string; readonly audioUrl: string | null; readonly leavesInMs: number }
  /** The voice of a banner already shown (a typed message is said a moment after it appears). */
  | { readonly t: 'signal-audio'; readonly id: string; readonly audioUrl: string }
  | { readonly t: 'signal-cancel'; readonly id: string }
  /** A message from the team: typed text (already in the listener's language) or a built-in one the phone words itself. */
  | { readonly t: 'message'; readonly text: string | null; readonly preset: string | null }
  | { readonly t: 'command'; readonly command: string; readonly data?: Record<string, unknown> }
  /** A song section; `translated` false: it could not be translated now and is shown as sung. */
  | { readonly t: 'song'; readonly hash: string; readonly title: string; readonly section: string; readonly text: string; readonly nextLabel: string | null; readonly nextLine: string | null; readonly audioUrl: string | null; readonly translated: boolean }
  | { readonly t: 'song-clear' }
  /** DEMO-CHURCH: the live translation was stopped by the demo's daily limit (minutes) or its end. */
  | { readonly t: 'demo-stop'; readonly reason: 'limit' | 'ended'; readonly minutes: number | null }
  /** The church's event languages changed (one added mid-service): the phones' language pickers update. */
  | { readonly t: 'languages'; readonly languages: readonly ListenerLanguage[] }
  // Operator-facing (listeners ignore these):
  | { readonly t: 'listeners'; readonly listeners: readonly ListenerInfo[] }
  // Timing, to listeners: a clock reply, and "audio left the server at atMs".
  | { readonly t: 'pong'; readonly c: number; readonly s: number }
  | { readonly t: 'mark'; readonly seq: number; readonly atMs: number }
  /** The answer to a chat message the phone sent: delivered to the team, or why not. */
  | { readonly t: 'chat-ack'; readonly id: string; readonly ok: boolean; readonly reason?: 'slow' | 'busy' }
  /** The issue a description was sorted into; null when it could not be (no AI, a limit, an error). */
  | { readonly t: 'triage'; readonly issue: HelpIssue | null };

export type ClientMessage =
  | { readonly t: 'subscribe'; readonly language: string; readonly voice?: string | null | undefined }
  | { readonly t: 'diag'; readonly state: Record<string, unknown> }
  /** Reply to a mark: the trip here (clocks aligned by ping) and the phone's playout buffer. */
  | { readonly t: 'played'; readonly seq: number; readonly transitMs: number; readonly bufferMs: number | null }
  | { readonly t: 'problem'; readonly state: Record<string, unknown> }
  | { readonly t: 'tone'; readonly played: boolean }
  /** Clock alignment: the phone's time now; answered with a pong carrying the server's. */
  | { readonly t: 'ping'; readonly c: number }
  /** What the guided help found on the phone. */
  | { readonly t: 'help'; readonly issue: HelpIssue | null; readonly tried: readonly HelpStep[]; readonly solved: boolean | null; readonly escalated: boolean }
  /** A message to the team, in the listener's own language. */
  | { readonly t: 'chat'; readonly id: string; readonly text: string }
  /** A description to sort into one of the guide's issues. */
  | { readonly t: 'triage'; readonly text: string };

export interface Conn {
  readonly id: string;
  readonly churchId: string;
  readonly role: ConnRole;
  readonly deviceCode: string;
  language: string | null;
  /** The preset voice this device listens in; null for the default. */
  voice: string | null;
  name: string | null;
  readonly connectedAtMs: number;
  /** Last diagnostics this device reported, and whether it raised a problem. */
  diag: Record<string, unknown> | null;
  problem: boolean;
  tone: { played: boolean; atMs: number } | null;
  delivery: Delivery | null;
  send(message: ServerMessage): void;
}

/** A connection with nothing reported yet. */
export function makeConn(base: Pick<Conn, 'id' | 'churchId' | 'role' | 'deviceCode' | 'send'> & Partial<Pick<Conn, 'language' | 'voice' | 'name' | 'connectedAtMs'>>): Conn {
  return { language: null, voice: null, name: null, connectedAtMs: Date.now(), ...base, diag: null, problem: false, tone: null, delivery: null };
}

export interface RealtimeHubOptions {
  /** The help summary of a device, for the listener list. */
  readonly helpOf?: (churchId: string, deviceCode: string) => HelpSummary | null;
}

export class RealtimeHub {
  readonly #helpOf: (churchId: string, deviceCode: string) => HelpSummary | null;
  constructor(options: RealtimeHubOptions = {}) {
    this.#helpOf = options.helpOf ?? (() => null);
  }

  readonly #byChurch = new Map<string, Map<string, Conn>>();
  /** Churches with a roster push already scheduled (see broadcastListenersSoon). */
  readonly #rosterPending = new Set<string>();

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
  sendText(churchId: string, language: string, text: string, final: boolean, entry: number): void {
    for (const c of this.#group(churchId)) {
      if (c.role === 'operator' || c.language === language) c.send({ t: 'text', language, text, final, entry });
    }
  }

  sendSourceText(churchId: string, text: string, final: boolean, entry: number): void {
    for (const c of this.#group(churchId)) c.send({ t: 'source-text', text, final, entry });
  }

  toChurch(churchId: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) c.send(message);
  }

  toLanguage(churchId: string, language: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) if (c.language === language) c.send(message);
  }

  /** The devices hearing one stream: a language in one voice (null = the default voice). */
  toStream(churchId: string, language: string, voice: string | null, message: ServerMessage): void {
    for (const c of this.#group(churchId)) if (c.language === language && c.voice === voice) c.send(message);
  }

  /** A single listener device (there may briefly be more than one tab). */
  toDevice(churchId: string, deviceCode: string, message: ServerMessage): void {
    for (const c of this.#group(churchId)) if (c.deviceCode === deviceCode) c.send(message);
  }

  /** Exactly one connection. */
  /** Returns whether the connection was found (and the message sent). */
  toConn(churchId: string, connId: string, message: ServerMessage): boolean {
    const conn = this.#find(churchId, connId);
    conn?.send(message);
    return conn !== undefined;
  }

  countListeners(churchId: string, language?: string): number {
    let n = 0;
    for (const c of this.#group(churchId)) {
      if (c.role !== 'listener') continue;
      if (language === undefined || c.language === language) n++;
    }
    return n;
  }

  /** Every connected device that consumes a language (listeners, line-outs), with the language it chose. */
  consumers(churchId: string): { id: string; language: string; voice: string | null; role: Exclude<ConnRole, 'operator'> }[] {
    const out: { id: string; language: string; voice: string | null; role: Exclude<ConnRole, 'operator'> }[] = [];
    for (const c of this.#group(churchId)) {
      if (c.role !== 'operator' && c.language !== null) out.push({ id: c.id, language: c.language, voice: c.voice, role: c.role });
    }
    return out;
  }

  /** The listener/line-out/worship devices connected to a church, for the operator panel. */
  listeners(churchId: string): ListenerInfo[] {
    const out: ListenerInfo[] = [];
    for (const c of this.#group(churchId)) {
      if (c.role === 'operator') continue;
      out.push({ connId: c.id, deviceCode: c.deviceCode, role: c.role, language: c.language, voice: c.voice, name: c.name, connectedAtMs: c.connectedAtMs, problem: c.problem, diag: c.diag, health: deriveHealth(c.diag), delivery: c.delivery, tone: c.tone, help: c.role === 'listener' ? this.#helpOf(churchId, c.deviceCode) : null });
    }
    return out;
  }

  /** Pushes the current listener list to every operator in the church. */
  broadcastListeners(churchId: string): void {
    const listeners = this.listeners(churchId);
    for (const c of this.#group(churchId)) if (c.role === 'operator') c.send({ t: 'listeners', listeners });
  }

  /**
   * Pushes the roster within a second, coalescing bursts: delay reports arrive
   * from every phone every couple of seconds and must not each trigger a push.
   */
  broadcastListenersSoon(churchId: string): void {
    if (this.#rosterPending.has(churchId)) return;
    this.#rosterPending.add(churchId);
    setTimeout(() => {
      this.#rosterPending.delete(churchId);
      this.broadcastListeners(churchId);
    }, 1000).unref();
  }

  get(churchId: string, connId: string): Conn | undefined {
    return this.#find(churchId, connId);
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

  /** Names every connection of a device (the operator's own label for a phone). */
  setName(churchId: string, deviceCode: string, name: string | null): void {
    for (const c of this.#group(churchId)) if (c.deviceCode === deviceCode) c.name = name;
  }

  listChurches(): string[] {
    return [...this.#byChurch.keys()];
  }
}
