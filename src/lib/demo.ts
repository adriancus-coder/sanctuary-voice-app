/**
 * DEMO-CHURCH: a demo church has an end date (`demoUntil`, a calendar day, its
 * last day) set at the church account. It ends at midnight Norway time
 * (Europe/Oslo), whatever the time zone of the server or the phone. The daily
 * limit of live translation minutes counts Europe/Oslo days too.
 */
export const DEMO_TIME_ZONE = 'Europe/Oslo';

/** A calendar day written YYYY-MM-DD. */
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const osloDay = new Intl.DateTimeFormat('en-CA', { timeZone: DEMO_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The day in Norway at a moment, YYYY-MM-DD. */
export function osloDayOf(ms: number = Date.now()): string {
  return osloDay.format(new Date(ms));
}

/** A demo has ended once its last day is over in Norway; null (no demo) never ends. */
export function demoEnded(demoUntil: string | null | undefined, ms: number = Date.now()): boolean {
  return typeof demoUntil === 'string' && demoUntil < osloDayOf(ms);
}

/** A day for people: "31 ianuarie 2027" / "31. januar 2027" / "31 January 2027". */
export function formatDemoDay(lang: string, day: string): string {
  const locale = lang === 'nb' || lang === 'no' ? 'nb-NO' : lang === 'ro' ? 'ro-RO' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}
