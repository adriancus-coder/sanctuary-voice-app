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

/** The app's native side (ListeningPlugin.java): a playback service with its notice. */
interface ListeningPlugin {
  start(options: { title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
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
    await plugin.start({ title, text });
  } catch (err) {
    // The sound still plays while the app is open; only the locked screen is lost.
    console.warn('The playback service did not start', err);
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
