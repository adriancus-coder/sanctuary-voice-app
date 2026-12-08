/**
 * What the Android app adds around the same web client. In a browser none of
 * this runs: `isNativeApp()` is false and every function here does nothing.
 *
 * The app injects `window.Capacitor` before the page's own scripts run. The
 * Capacitor library itself is loaded only inside the app, so browsers never
 * download it.
 */
interface InjectedBridge {
  isNativePlatform?: () => boolean;
}

/**
 * The app's native side: a playback service with its notice, and the state of
 * the headphones. Android implements it in ListeningPlugin.java. A later iOS
 * app implements the same plugin, `Listening`, with the same methods and the
 * same `headphonesChange` event (from the audio session's current route and
 * its route-change notification), and the rule below works there unchanged.
 */
interface ListeningPlugin {
  start(options: { title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
  /** New wording for the notice while the service runs. */
  notice(options: { title: string; text: string }): Promise<void>;
  /** Whether wired or Bluetooth headphones are connected right now. */
  headphones(): Promise<{ connected: boolean }>;
  addListener(event: 'headphonesChange', listener: (state: { connected: boolean }) => void): Promise<{ remove(): Promise<void> }>;
}

/** True inside the Android app (the Capacitor shell), false in any browser. */
export function isNativeApp(): boolean {
  const bridge = (window as { Capacitor?: InjectedBridge }).Capacitor;
  return bridge?.isNativePlatform?.() === true;
}

// The plugin object answers every property name, `then` included, so it must
// never be the value a promise resolves with: it stays wrapped in an object.
let loading: Promise<{ plugin: ListeningPlugin }> | null = null;

function listening(): Promise<{ plugin: ListeningPlugin }> {
  loading ??= import('@capacitor/core').then(({ registerPlugin }) => ({
    plugin: registerPlugin<ListeningPlugin>('Listening'),
  }));
  return loading;
}

/**
 * Tells Android the app is playing, so the sound continues with the screen
 * locked. Call it from the listener's own tap, while the app is on screen:
 * Android does not allow it later. `title` and `text` are the two lines of the
 * notice Android shows meanwhile.
 */
export async function keepSoundAlive(title: string, text: string): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { plugin } = await listening();
    try {
      await plugin.start({ title, text });
    } catch {
      // Not on screen (the sound came back by itself, headphones reconnected):
      // Android refuses a new start, but a service that still runs keeps going
      // and only needs its wording changed.
      await plugin.notice({ title, text });
    }
  } catch (err) {
    // The sound still plays while the app is open; only the locked screen is lost.
    console.warn('The playback service did not start', err);
  }
}

/** Changes the two lines of the notice (for example to "connect headphones"). Nothing happens when no service runs. */
export async function changeNotice(title: string, text: string): Promise<void> {
  if (!isNativeApp() || loading === null) return;
  try {
    const { plugin } = await loading;
    await plugin.notice({ title, text });
  } catch (err) {
    console.warn('The notice did not change', err);
  }
}

/**
 * Follows whether headphones are connected: `onChange` is called with the state
 * now and again on every change. Only the installed app can tell; in a browser
 * `onChange` is never called. An app built before this existed cannot tell
 * either, and is treated the same way: no state, nothing held back.
 * Returns the function that stops following.
 */
export async function watchHeadphones(onChange: (connected: boolean) => void): Promise<() => void> {
  if (!isNativeApp()) return () => undefined;
  try {
    const { plugin } = await listening();
    const handle = await plugin.addListener('headphonesChange', (state) => {
      onChange(state.connected);
    });
    onChange((await plugin.headphones()).connected);
    return () => {
      void handle.remove();
    };
  } catch (err) {
    console.warn('The headphones cannot be followed', err);
    return () => undefined;
  }
}

/** The sound was stopped: the notice goes away and the phone may sleep again. */
export async function letSoundRest(): Promise<void> {
  if (!isNativeApp() || loading === null) return;
  try {
    const { plugin } = await loading;
    await plugin.stop();
  } catch (err) {
    console.warn('The playback service did not stop', err);
  }
}
