/**
 * Keeps a listener's screen on while they follow the service.
 *
 * The Screen Wake Lock is released by the browser every time the page is
 * hidden (screen locked, app switched), so it is asked for again whenever the
 * page comes back. Browsers without the API (iPhones before iOS 16.4) get the
 * old fallback: a tiny, silent, looping inline video, which iOS treats as
 * "media playing" and so does not dim the screen off.
 */
import { wakeLockIgnored } from '../../../src/lib/install.ts';
import { isStandalone } from './install.ts';

/** Two seconds of a 16×16 black H.264 frame, no audio track (about 1.5 KB). */
const SILENT_VIDEO = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMrbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHNbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAThzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAK/+EAFmdCwArZHsBEAAADAAQAAAMACDxImSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAApAAAAKQAAAABhzdHRzAAAAAAAAAAEAAAACAABAAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAACAAAAAQAAABxzdHN6AAAAAAAAAAAAAAACAAAChgAAAAoAAAAUc3RjbwAAAAAAAAABAAADWwAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjAuMTYuMTAwAAAACGZyZWUAAAKYbWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMxMDggMzFlMTlmOSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjMgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAOZYiEBb///w9FAAFPf4AAAAAGQZo4CvqA';

export function keepScreenOn(): () => void {
  let stopped = false;
  const isStopped = (): boolean => stopped;
  let lock: WakeLockSentinel | null = null;
  let video: HTMLVideoElement | null = null;
  const hasApi = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  const alsoVideo = wakeLockIgnored(navigator.userAgent, isStandalone());

  const hold = async (): Promise<void> => {
    if (isStopped() || document.visibilityState !== 'visible') return;
    // A home-screen app on an older iPhone is given the lock, but its screen dims all the same.
    if (alsoVideo) playVideo();
    if (hasApi) {
      if (lock && !lock.released) return;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (isStopped()) {
          void sentinel.release().catch(() => undefined);
          return;
        }
        lock = sentinel;
        return;
      } catch {
        // Refused (e.g. no user tap yet on some browsers, or low battery mode):
        // fall through to the video, and try the lock again on the next tap.
      }
    }
    playVideo();
  };

  const playVideo = (): void => {
    if (!video) {
      video = document.createElement('video');
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('aria-hidden', 'true');
      video.muted = true;
      video.loop = true;
      video.src = SILENT_VIDEO;
      video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;left:0;top:0;';
      document.body.appendChild(video);
    }
    if (video.paused) void video.play().catch(() => undefined);
  };

  const onVisibility = (): void => {
    void hold();
  };
  // Some browsers only grant the lock (or play the video) after a tap, so every
  // tap is another chance; it does nothing while the lock is already held.
  const onTap = (): void => {
    void hold();
  };

  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('pointerdown', onTap, { passive: true });
  void hold();

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('pointerdown', onTap);
    void lock?.release().catch(() => undefined);
    lock = null;
    if (video) {
      video.pause();
      video.remove();
      video = null;
    }
  };
}
