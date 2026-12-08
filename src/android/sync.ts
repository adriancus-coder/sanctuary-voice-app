/**
 * Prepares the Android project for a build: copies the built client into it
 * (Capacitor's own `sync`) and writes the site's address into the offline page
 * that ships inside the app, so that page knows where to go back to.
 *
 * Run with Node 24 after `npm run build:client`:  npm run android:sync
 * SV_APP_URL is the site the app opens; capacitor.config.ts and the Gradle
 * build read the same variable.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

export const DEFAULT_APP_URL = 'https://next.sanctuaryvoice.com';
/** What `client/public/app-offline.html` carries in place of the address. */
export const PLACEHOLDER = '__SV_APP_URL__';
const BUNDLED_PAGE = 'android/app/src/main/assets/public/app-offline.html';

/** The offline page with the site's start address written in. */
export function withAddress(page: string, appUrl: string): string {
  if (!page.includes(PLACEHOLDER)) throw new Error(`the offline page has no ${PLACEHOLDER} to replace`);
  const home = new URL(appUrl);
  if (home.protocol !== 'https:') throw new Error('SV_APP_URL must be an https address');
  return page.replaceAll(PLACEHOLDER, `${home.origin}/`);
}

function main(): void {
  const appUrl = process.env['SV_APP_URL'] ?? DEFAULT_APP_URL;
  const sync = spawnSync('npx', ['cap', 'sync', 'android'], { stdio: 'inherit' });
  if (sync.status !== 0) {
    process.exitCode = sync.status ?? 1;
    return;
  }
  writeFileSync(BUNDLED_PAGE, withAddress(readFileSync(BUNDLED_PAGE, 'utf8'), appUrl));
  console.log(`Android project ready; the app opens ${new URL(appUrl).origin}/`);
}

if (import.meta.main) main();
