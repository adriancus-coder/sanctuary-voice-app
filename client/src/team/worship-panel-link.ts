/**
 * WORSHIP-TRANSLATE-PANEL: what the panel (framed by the worship app) and the
 * worship page say to each other with `postMessage`. Pure, so it runs under
 * `node --test`; the worship app's side is public/sv-panel.js there.
 *
 * Panel → worship page (only to the origin its code was given for):
 *   { source: 'sv-panel', type: 'state', running, mic, reconnecting, height }
 *   { source: 'sv-panel', type: 'stopped', id, ok }      the answer to a stop
 *   { source: 'sv-panel', type: 'closed', reason }       no session (expired code, role)
 * Worship page → panel (accepted only from that origin, from the parent):
 *   { source: 'worship', type: 'stop', id }               "Oprești și traducerea?" → Da
 */
import type { MicSending } from './mic.ts';

export interface PanelState {
  readonly running: boolean;
  readonly mic: MicSending;
  /** The live connection or the microphone is coming back. */
  readonly reconnecting: boolean;
  /** The panel's height in CSS pixels, so the frame fits it without its own scrollbar. */
  readonly height: number;
}

export type PanelMessage =
  | ({ readonly source: 'sv-panel'; readonly type: 'state' } & PanelState)
  | { readonly source: 'sv-panel'; readonly type: 'stopped'; readonly id: string; readonly ok: boolean }
  | { readonly source: 'sv-panel'; readonly type: 'closed'; readonly reason: string };

export interface StopRequest {
  readonly type: 'stop';
  readonly id: string;
}

export function stateMessage(state: PanelState): PanelMessage {
  return { source: 'sv-panel', type: 'state', ...state, height: Math.ceil(state.height) };
}

/**
 * A request from the worship page, or null: anything from another origin or
 * another window, or shaped otherwise, is ignored.
 */
export function parseParentMessage(data: unknown, origin: string, allowedOrigin: string | null, fromParent: boolean): StopRequest | null {
  if (!fromParent || allowedOrigin === null || origin !== allowedOrigin) return null;
  if (typeof data !== 'object' || data === null) return null;
  const message = data as Record<string, unknown>;
  if (message['source'] !== 'worship' || message['type'] !== 'stop') return null;
  const id = message['id'];
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  return { type: 'stop', id };
}

/** Whether the panel should say "reconnecting": running, and the channel or this tab's microphone is not through. */
export function isReconnecting(running: boolean, linkLost: boolean, mic: MicSending): boolean {
  return running && (linkLost || mic === 'connecting' || mic === 'failed');
}

/** Listeners per language, from the operator channel's roster (listeners only). */
export function listenersByLanguage(roster: readonly { readonly role: string; readonly language: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const person of roster) {
    if (person.role !== 'listener' || person.language === null) continue;
    counts.set(person.language, (counts.get(person.language) ?? 0) + 1);
  }
  return counts;
}

/** The code in the panel's address (`?c=`), or null. */
export function codeOf(search: string): string | null {
  const code = new URLSearchParams(search).get('c');
  return code !== null && code.length >= 16 && code.length <= 128 ? code : null;
}
