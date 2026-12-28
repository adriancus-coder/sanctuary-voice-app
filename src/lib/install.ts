/**
 * PWA-INSTALL: which way this browser can put the listener page on the home
 * screen. Pure rules, so they are tested without a browser.
 */

export interface InstallFacts {
  readonly userAgent: string;
  readonly touchPoints: number;
  /** Already the installed app: its own window, or the Android shell. */
  readonly installed: boolean;
  /** The browser handed over its own install question (`beforeinstallprompt`). */
  readonly canPrompt: boolean;
}

/** `prompt`: a button opens the browser's question; `steps`: iPhone, where only the person can do it; null: nothing to offer. */
export type InstallWay = 'prompt' | 'steps' | null;

/** iPhone or iPad (iPadOS presents itself as a Mac with a touch screen). */
export function isAppleTouch(f: Pick<InstallFacts, 'userAgent' | 'touchPoints'>): boolean {
  return /iPhone|iPad|iPod/.test(f.userAgent) || (f.userAgent.includes('Macintosh') && f.touchPoints > 1);
}

export function installWay(f: InstallFacts): InstallWay {
  if (f.installed) return null;
  if (isAppleTouch(f)) {
    // The page inside another app (Facebook, Instagram…) has no "Add to Home Screen"; real browsers say "Safari/".
    return f.userAgent.includes('Safari/') ? 'steps' : null;
  }
  return f.canPrompt && /Android/i.test(f.userAgent) ? 'prompt' : null;
}

const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

/** "Not now" holds for 30 days. `saved` is what was stored: the time of the tap. */
export function stillDismissed(saved: string | null, now: number): boolean {
  const at = Number(saved ?? NaN);
  return Number.isFinite(at) && now - at < DISMISS_MS;
}

/**
 * Home-screen apps before iOS 18.4 grant the screen wake lock but do not honour
 * it, so the silent video has to keep the screen on there as well.
 */
export function wakeLockIgnored(userAgent: string, standalone: boolean): boolean {
  if (!standalone) return false;
  const v = /(?:iPhone|iPad|iPod).* OS (\d+)_(\d+)/.exec(userAgent);
  if (!v) return false;
  const major = Number(v[1]);
  return major < 18 || (major === 18 && Number(v[2]) < 4);
}
