/**
 * The live session wired to the real browser: the operator's microphone, the
 * app's realtime channel, the team API, Web Locks for "which tab sends", the
 * Screen Wake Lock and the page's own events. Kept apart from live-session.ts
 * so that file's rules can be tested without a browser.
 */
import { RealtimeClient } from '../listener/realtime.ts';
import { api } from './api.ts';
import { LiveSession } from './live-session.ts';
import { OperatorMic } from './mic.ts';

/** One name per origin: only one tab of this browser sends the operator's microphone. */
const MIC_TURN_LOCK = 'sanctuary-voice-operator-mic';

function holdMicTurn(granted: () => void, signal: AbortSignal): void {
  const locks = 'locks' in navigator ? navigator.locks : undefined;
  if (locks === undefined) {
    granted();
    return;
  }
  // Waits in line behind another tab that sends; held until the session ends (the signal aborts).
  locks
    .request(MIC_TURN_LOCK, { signal }, () => {
      granted();
      return new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            resolve();
          },
          { once: true },
        );
      });
    })
    .catch(() => {
      // Aborted while waiting: the session ended. Any other refusal: send from this tab as before.
      if (!signal.aborted) granted();
    });
}

/**
 * `askBeforeLeaving: false` for the panel inside the worship app: there the
 * worship page asks its own question before it leaves live (and only once).
 */
export function createLiveSession(churchSlug: string, options: { askBeforeLeaving?: boolean } = {}): LiveSession<OperatorMic> {
  const ask = options.askBeforeLeaving !== false;
  return new LiveSession<OperatorMic>({
    createMic: () => {
      const mic = new OperatorMic();
      // LIVE-STATUS: this computer's LiveKit reconnects and a poor connection go to the server's event log.
      mic.onLinkEvent = (event) => {
        void api.liveEvent({ kind: event.kind, ...('ms' in event ? { ms: Math.round(event.ms) } : {}), ...('code' in event ? { code: event.code } : {}) }).catch(() => undefined);
      };
      return mic;
    },
    micWasEnabled: () => OperatorMic.wasEnabled(),
    openChannel: (handlers) => new RealtimeClient(`/api/live/ws?church=${encodeURIComponent(churchSlug)}&role=operator`, handlers),
    loadState: () => api.state().then((r) => r.state),
    loadLanguages: () => api.languages().then((r) => r.languages),
    holdMicTurn,
    page: {
      addEventListener: (type, listener) => {
        if (ask) window.addEventListener(type, listener);
      },
      removeEventListener: (type, listener) => {
        window.removeEventListener(type, listener);
      },
      document,
      wakeLock: 'wakeLock' in navigator ? navigator.wakeLock : undefined,
    },
    now: () => Date.now(),
  });
}
