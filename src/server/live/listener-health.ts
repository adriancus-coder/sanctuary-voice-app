/**
 * Turns a phone's raw diagnostics into what the operator reads: a state in
 * plain terms, whether sound is really arriving, and what kind of phone and
 * browser it is. The phone reports small facts (is the page visible, is sound
 * on, is text shown); the wording is the operator screen's job.
 */
export type ListenerStatus = 'opened' | 'listening' | 'listening-reading' | 'reading' | 'away';

export interface ListenerHealth {
  /** What the person is doing with the app. */
  readonly status: ListenerStatus;
  /** The phone keeps losing its connection. */
  readonly weak: boolean;
  /** Sound is on and audio data is arriving normally; null when sound is off or unknown. */
  readonly audioOk: boolean | null;
  readonly lowBandwidth: boolean;
  /** "Android 14 · Chrome 131"; null until the phone has reported. */
  readonly device: string | null;
  /** The app's own version, when the phone reports one. */
  readonly app: string | null;
  /**
   * Whether headphones are connected. Only the installed app can tell; for a
   * browser this is always null, and the team is shown nothing about it.
   */
  readonly headphones: boolean | null;
  /** The person asked for sound and the app keeps it off for want of headphones. */
  readonly heldForHeadphones: boolean;
}

const UNKNOWN: ListenerHealth = { status: 'opened', weak: false, audioOk: null, lowBandwidth: false, device: null, app: null, headphones: null, heldForHeadphones: false };

export function deriveHealth(diag: Record<string, unknown> | null): ListenerHealth {
  if (diag === null) return UNKNOWN;
  const playing = diag['playing'] === true;
  const text = diag['text'] === true;
  let status: ListenerStatus;
  // A locked phone that still plays is listening with the screen off, not gone.
  if (diag['visible'] === false) status = playing ? 'listening' : 'away';
  else if (playing && text) status = 'listening-reading';
  else if (playing) status = 'listening';
  else if (text) status = 'reading';
  else status = 'opened';
  const ua = diag['ua'] ?? diag['userAgent'];
  const app = diag['app'];
  // Taken only from the installed app ("app 1.2.0"); a browser's word on headphones is not used.
  const inApp = typeof app === 'string' && app.startsWith('app ');
  const headphones = inApp && typeof diag['headphones'] === 'boolean' ? diag['headphones'] : null;
  return {
    status,
    weak: diag['weak'] === true,
    audioOk: playing && typeof diag['audioOk'] === 'boolean' ? diag['audioOk'] : null,
    lowBandwidth: diag['lowBandwidth'] === true,
    device: typeof ua === 'string' && ua.length > 0 ? describeDevice(ua) : null,
    app: typeof app === 'string' && app.length > 0 ? app.slice(0, 40) : null,
    headphones,
    heldForHeadphones: headphones === false && diag['heldForHeadphones'] === true,
  };
}

function major(match: RegExpExecArray | null): string {
  return match?.[1] !== undefined ? ` ${match[1]}` : '';
}

/** A short "system · browser" label from a user-agent string. Best-effort, never throws. */
export function describeDevice(ua: string): string {
  let system: string;
  if (/Android/i.test(ua)) system = `Android${major(/Android (\d+)/i.exec(ua))}`;
  else if (/iPhone/i.test(ua)) system = `iPhone${major(/iPhone OS (\d+)/i.exec(ua)).replace(' ', ' iOS ')}`;
  else if (/iPad/i.test(ua)) system = `iPad${major(/OS (\d+)/i.exec(ua)).replace(' ', ' iOS ')}`;
  else if (/Windows/i.test(ua)) system = 'Windows';
  else if (/Mac OS X/i.test(ua)) system = 'Mac';
  else if (/CrOS/i.test(ua)) system = 'ChromeOS';
  else if (/Linux/i.test(ua)) system = 'Linux';
  else system = '';

  // Order matters: most browsers also say "Chrome" and "Safari".
  let browser: string;
  if (/SanctuaryVoice\//i.test(ua)) browser = `Sanctuary Voice${major(/SanctuaryVoice\/(\d+(?:\.\d+)*)/i.exec(ua))}`;
  else if (/SamsungBrowser/i.test(ua)) browser = `Samsung Internet${major(/SamsungBrowser\/(\d+)/i.exec(ua))}`;
  else if (/EdgA?\//i.test(ua) || /EdgiOS\//i.test(ua)) browser = `Edge${major(/Edg(?:A|iOS)?\/(\d+)/i.exec(ua))}`;
  else if (/OPR\//i.test(ua)) browser = `Opera${major(/OPR\/(\d+)/i.exec(ua))}`;
  else if (/FxiOS|Firefox/i.test(ua)) browser = `Firefox${major(/(?:FxiOS|Firefox)\/(\d+)/i.exec(ua))}`;
  else if (/CriOS|Chrome/i.test(ua)) browser = `Chrome${major(/(?:CriOS|Chrome)\/(\d+)/i.exec(ua))}`;
  else if (/Safari/i.test(ua)) browser = `Safari${major(/Version\/(\d+)/i.exec(ua))}`;
  else browser = '';

  return [system, browser].filter((part) => part.length > 0).join(' · ') || 'Unknown device';
}
