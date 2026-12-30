/**
 * NEXT-PROGRAM: the church's next program (service, gathering), as the worship
 * app sends it. Shared by the server and the participant page.
 *
 * Times are always shown in the church's own time zone: "Sunday 10:00" is what
 * stands on the church's door, wherever the phone is.
 */
export interface Program {
  readonly name: string;
  /** YYYY-MM-DD, the church's local date. */
  readonly date: string;
  /** HH:MM, the church's local time; null when the program has no time. */
  readonly time: string | null;
  /** The moment it starts (ms); the start of the day when it has no time. */
  readonly startsAt: number;
  readonly timeZone: string;
}

/** A program that has begun is still "the next one" this long: people arrive late, and the translation may start late. */
export const PROGRAM_GRACE_MS = 60 * 60_000;

/** The date (YYYY-MM-DD) it is at a moment, in a time zone. */
export function dayIn(timeZone: string, now: number): string {
  // en-CA writes YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

/** The programs still ahead (or just begun), the soonest first. */
export function upcomingPrograms(programs: readonly Program[], now: number): Program[] {
  return programs
    .filter((p) => (p.time === null ? p.date >= dayIn(p.timeZone, now) : p.startsAt + PROGRAM_GRACE_MS > now))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
}

const DAY_MS = 24 * 60 * 60_000;
const utcDay = (date: string): number => Date.parse(`${date}T00:00:00Z`);

export interface ProgramWhen {
  /** Whole days from today: 0 = today, 1 = tomorrow. */
  readonly days: number;
  /** "Sunday, January 4", in the listener's language. */
  readonly day: string;
  /** "today" / "tomorrow" in the listener's language; null further away. */
  readonly near: string | null;
}

/** When a program is, in the words of a language. The language's own calendar words come from the phone. */
export function programWhen(program: Program, lang: string, now: number): ProgramWhen {
  const days = Math.round((utcDay(program.date) - utcDay(dayIn(program.timeZone, now))) / DAY_MS);
  // The church's calendar and digits, also in languages that usually count years or write numbers another way.
  const locale = `${lang}-u-ca-gregory-nu-latn`;
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(utcDay(program.date)));
  const near = days === 0 || days === 1 ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day') : null;
  return { days, day, near };
}
