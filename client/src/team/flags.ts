/**
 * The church's "Arată steaguri la limbi", for the team screens: read once from
 * the settings and shared, so every card that shows a language follows it and
 * the Settings switch changes them all at once. Flags are shown until the
 * answer is known (and with an older server, which does not send the setting).
 */
import { signal } from '@preact/signals';
import { api } from './api.ts';

export const showFlags = signal(true);

let asked = false;

/** Reads the setting once per page load; safe to call from every card. */
export function loadShowFlags(): void {
  if (asked) return;
  asked = true;
  api
    .settings()
    .then((r) => {
      showFlags.value = r.settings.showFlags !== false;
    })
    .catch(() => {
      // Not known this time: ask again when the next card mounts.
      asked = false;
    });
}
