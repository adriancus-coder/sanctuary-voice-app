/**
 * "Reîncarcă" / "Reconectează" for the whole room at once. The team taps one
 * button and every phone it concerns gets the command; each phone waits its own
 * small random moment first, so a full room does not ask the server for a new
 * page, ticket and audio grant at the same instant.
 */
import type { ListenerInfo } from './realtime.ts';

export const ROOM_COMMANDS = ['reload', 'reconnect'] as const;
export type RoomCommand = (typeof ROOM_COMMANDS)[number];

/** Each phone in a room command waits this long per phone in the room, ... */
export const SPREAD_PER_PHONE_MS = 50;
/** ... but never longer than this: a reconnect that takes too long is a problem of its own. */
export const MAX_SPREAD_MS = 5000;

export interface RoomCommandPlan {
  /** One entry per connection to send to, with its wait before acting. */
  readonly sends: readonly { readonly connId: string; readonly deviceCode: string; readonly delayMs: number }[];
  /** Distinct phones reached (one phone may have two tabs open). */
  readonly devices: number;
  /** The longest wait any phone may be given. */
  readonly spreadMs: number;
}

/** Sound on: the phone reports that it plays (listening, with or without text, screen on or off). */
export function hasSoundOn(listener: ListenerInfo): boolean {
  return listener.health.status === 'listening' || listener.health.status === 'listening-reading';
}

/**
 * Who gets a room command. Only listeners' phones: a line-out feeds the sound
 * system and is never reloaded from here. A reload goes to every listener; a
 * reconnect only to those with sound on and a language chosen, since it rejoins
 * the audio of that language.
 */
export function planRoomCommand(listeners: readonly ListenerInfo[], command: RoomCommand, random: () => number = Math.random): RoomCommandPlan {
  const targets = listeners.filter((l) => l.role === 'listener' && (command === 'reload' || (l.language !== null && hasSoundOn(l))));
  const spreadMs = Math.min(MAX_SPREAD_MS, targets.length <= 1 ? 0 : targets.length * SPREAD_PER_PHONE_MS);
  const sends = targets.map((l) => ({ connId: l.connId, deviceCode: l.deviceCode, delayMs: Math.floor(random() * spreadMs) }));
  return { sends, devices: new Set(targets.map((l) => l.deviceCode)).size, spreadMs };
}
