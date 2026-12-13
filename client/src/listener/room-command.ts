/** The longest a phone waits before a room command, whatever the server says. */
export const ROOM_COMMAND_MAX_WAIT_MS = 10_000;

/**
 * How long to wait before a command sent to the whole room ("Reîncarcă la toți",
 * "Reconectează pe toți"): the server gives each phone its own short wait so a
 * full room is spread out. A command for this phone alone carries none: at once.
 */
export function roomCommandWait(data: Record<string, unknown>): number {
  const wait = data['delayMs'];
  if (typeof wait !== 'number' || !Number.isFinite(wait) || wait <= 0) return 0;
  return Math.min(Math.floor(wait), ROOM_COMMAND_MAX_WAIT_MS);
}
