/**
 * PWA-INSTALL: the listener page on the phone's home screen. Loaded with the
 * page's first script (main.tsx), because Android's browser may offer the
 * install before the listener app itself has arrived.
 */
import { computed, signal } from '@preact/signals';
import { installWay, stillDismissed } from '../../../src/lib/install.ts';
import { isNativeApp } from '../native.ts';

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED = 'sv:install-later';

function readDismissed(): boolean {
  try {
    return stillDismissed(localStorage.getItem(DISMISSED), Date.now());
  } catch {
    return false;
  }
}

const promptEvent = signal<InstallPromptEvent | null>(null);
const dismissed = signal(readDismissed());

/** Opened from the home screen, in its own window. */
export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** What the card offers now; null hides it. */
export const installOffer = computed(() =>
  dismissed.value
    ? null
    : installWay({
        userAgent: navigator.userAgent,
        touchPoints: navigator.maxTouchPoints,
        installed: isStandalone() || isNativeApp(),
        canPrompt: promptEvent.value !== null,
      }),
);

export function installLater(): void {
  dismissed.value = true;
  try {
    localStorage.setItem(DISMISSED, String(Date.now()));
  } catch {
    /* private mode: hidden for this visit only */
  }
}

/** Opens the browser's own install question. The browser allows it once per event. */
export async function promptInstall(): Promise<void> {
  const event = promptEvent.value;
  if (event === null) return;
  await event.prompt();
  await event.userChoice;
  promptEvent.value = null;
}

export function watchInstall(): void {
  addEventListener('beforeinstallprompt', (event) => {
    // On a computer the browser keeps its own way to offer it.
    if (!/Android/i.test(navigator.userAgent)) return;
    event.preventDefault();
    promptEvent.value = event as InstallPromptEvent;
  });
  addEventListener('appinstalled', () => {
    promptEvent.value = null;
  });
}
