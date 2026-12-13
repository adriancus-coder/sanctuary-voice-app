/**
 * The few lines the listener app must be able to say before it has reached the
 * server (which is where every other string comes from): no connection, no
 * such church, try again. Kept in the app itself, in every built-in listener
 * language, chosen by the phone's language with English as the fallback —
 * never Romanian for someone whose phone is in another language.
 */
import { STARTUP_LINES, type StartupLine } from '../../../src/i18n/startup-lines.ts';
import { bundle } from './i18n.ts';
import { phoneLanguage } from './device.ts';

function builtIn(line: StartupLine): string {
  const phone = phoneLanguage();
  const lang = phone === 'no' || phone === 'nn' ? 'nb' : phone;
  return (STARTUP_LINES[lang] ?? STARTUP_LINES['en'])?.[line] ?? '';
}

/** The wording for a failure (or "try again"): the server's string once loaded, else the built-in line. */
export function startupLine(kind: string): string {
  const fromServer = bundle.value?.strings[`error.${kind}`];
  if (fromServer !== undefined) return fromServer;
  return builtIn(kind === 'noConnection' || kind === 'noChurch' || kind === 'noAddress' || kind === 'retry' ? kind : 'other');
}
