import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android app is a thin shell around the same web client. It loads the live
 * site (so the app is always the current version and everything stays
 * same-origin: sign-in cookies, passkeys, the realtime channel), and adds what a
 * browser tab cannot do: open from the permanent address, keep the sound going
 * with the screen locked, and vibrate for quick signals.
 *
 * SV_APP_URL is the site the app opens (set by the build workflow); the built
 * client in `client/dist` is bundled too, and its `app-offline.html` is shown
 * when the site cannot be reached.
 */
const appUrl = process.env['SV_APP_URL'] ?? 'https://next.sanctuaryvoice.com';

const config: CapacitorConfig = {
  appId: 'com.sanctuaryvoice.app',
  appName: 'Sanctuary Voice',
  webDir: 'client/dist',
  server: {
    url: appUrl,
    androidScheme: 'https',
    errorPath: 'app-offline.html',
  },
  android: {
    backgroundColor: '#15193a',
  },
};

export default config;
