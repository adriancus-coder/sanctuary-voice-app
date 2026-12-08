/**
 * What the Android app adds around the same web client. In a browser none of
 * this runs: `isNativeApp()` is false.
 *
 * The app injects `window.Capacitor` before the page's own scripts run.
 */
interface InjectedBridge {
  isNativePlatform?: () => boolean;
}

/** True inside the Android app (the Capacitor shell), false in any browser. */
export function isNativeApp(): boolean {
  const bridge = (window as { Capacitor?: InjectedBridge }).Capacitor;
  return bridge?.isNativePlatform?.() === true;
}
