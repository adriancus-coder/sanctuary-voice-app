/**
 * PWA-INSTALL headless browser pass over the built client (run `npm run
 * build:client` first): the church's manifest from the first byte, what Chrome
 * says about installing it, the card on Android and iPhone, its memory, and a
 * fresh phone storage opened at the manifest's start address (what an iPhone
 * home-screen app is).
 *
 *   node scripts/browser-install.ts [out-dir]     (needs Chromium; port 8080 free)
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { BrowserContextOptions, Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/install';
const BASE = 'http://localhost:8080';
mkdirSync(OUT, { recursive: true });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
const phone = (userAgent: string, width: number, locale: string): BrowserContextOptions => ({ userAgent, viewport: { width, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale });

const t = await freshApp({ NODE_ENV: 'production', PUBLIC_BASE_URL: BASE });
const church = t.ctx.churches.create({ name: 'Maranata Stavanger', slug: 'maranata' });
t.ctx.churchLanguages.set(church.id, [{ code: 'ro' }, { code: 'nb' }, { code: 'en' }, { code: 'ar' }]);
await t.app.listen({ port: 8080, host: '127.0.0.1' });
const browser = await chromium.launch();

async function noSidewaysScroll(page: Page): Promise<void> {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sideways scroll');
}

try {
  // iPhone: the steps, then the choice remembered.
  for (const [locale, width] of [['ro-RO', 390], ['ar', 320]] as const) {
    const context = await browser.newContext(phone(IPHONE, width, locale));
    const page = await context.newPage();
    await page.goto(`${BASE}/maranata`);
    const card = page.locator('.lv-install');
    await card.waitFor();
    await card.locator('button').first().click();
    assert.equal(await card.locator('li').count(), 3);
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${OUT}/iphone-${locale}-${String(width)}.png`, fullPage: true });
    await card.locator('button').click();
    await card.waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('.lv-langs').waitFor();
    assert.equal(await card.count(), 0, 'the card came back after it was closed');
    await context.close();
  }

  // The installed iPhone app: storage of its own, opened at the manifest's start address.
  const res = await t.app.inject({ method: 'GET', url: '/maranata' });
  const href = /rel="manifest" href="([^"]+)"/.exec(res.body)?.[1] ?? '';
  const start = (await t.app.inject({ method: 'GET', url: href })).json<{ start_url: string }>().start_url;
  const installed = await browser.newContext(phone(IPHONE, 390, 'ro-RO'));
  await installed.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
  });
  const app = await installed.newPage();
  await app.goto(`${BASE}${start}`);
  await app.locator('.lv-lang').first().waitFor();
  assert.equal(await app.locator('.lv-church').textContent(), 'Maranata Stavanger');
  assert.equal(await app.locator('.lv-install').count(), 0, 'the installed app must not offer to install itself');
  // Language chosen once, then opened again from the icon: no language screen.
  await app.locator('.lv-lang').first().click();
  await app.locator('.lv--waiting').waitFor();
  await app.goto(`${BASE}${start}`);
  await app.locator('.lv--waiting').waitFor();
  await installed.close();

  // Android: Chrome's own verdict on the page, then the button.
  const android = await browser.newContext(phone(ANDROID, 360, 'nb-NO'));
  const page = await android.newPage();
  await page.goto(`${BASE}/maranata`);
  await page.locator('.lv-langs').waitFor();
  const cdp = await android.newCDPSession(page);
  const manifest = (await cdp.send('Page.getAppManifest')) as { url: string; errors: unknown[] };
  assert.ok(manifest.url.endsWith('/api/churches/maranata/manifest.webmanifest'), manifest.url);
  assert.deepEqual(manifest.errors, []);
  console.log('Chrome installability:', JSON.stringify(await cdp.send('Page.getInstallabilityErrors')));
  // Headless Chrome never sends the event: a stand-in checks that the button opens the browser's question.
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: () => {
        document.title = 'asked';
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    dispatchEvent(event);
  });
  await page.locator('.lv-install').waitFor();
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${OUT}/android-nb-360.png`, fullPage: true });
  await page.locator('.lv-lang').first().click();
  await page.locator('.lv--waiting .lv-install').waitFor();
  await page.screenshot({ path: `${OUT}/android-asteptare-360.png` });
  await page.locator('.lv-install button').first().click();
  await page.locator('.lv-install').waitFor({ state: 'detached' });
  assert.equal(await page.title(), 'asked');
  console.log('install pass: ok');
} finally {
  await browser.close();
  await t.app.close();
}
process.exit(0);
