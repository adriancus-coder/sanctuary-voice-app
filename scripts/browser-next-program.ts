/**
 * NEXT-PROGRAM and NEXT-START-NOTICE, headless browser pass over the built client
 * (run `npm run build:client` first): the next program on the waiting and choose
 * screens, "tell me when it starts" with its states, and what the service worker
 * shows when a push arrives. The browser's push service is replaced by a stand-in
 * (it cannot be reached here); everything else is the real page and server.
 *
 *   node scripts/browser-next-program.ts [out-dir]     (needs Chromium; port 8080 free)
 */
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';

const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');
const OUT = process.argv[2] ?? 'test-results/next-program';
const BASE = 'http://localhost:8080';
mkdirSync(OUT, { recursive: true });

const t = await freshApp({ NODE_ENV: 'production', PUBLIC_BASE_URL: BASE });
const church = t.ctx.churches.create({ name: 'Maranata Stavanger', slug: 'maranata' });
t.ctx.churchLanguages.set(church.id, [{ code: 'ro' }, { code: 'nb' }, { code: 'en' }, { code: 'ar' }]);
const { pairing } = t.ctx.bridgeStore.createPairing(church.id, 'Worship');
const DAY = 24 * 60 * 60_000;
const at = (days: number, time: string, name: string) => {
  const date = new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
  return { name, date, time, startsAt: Date.parse(`${date}T${time}:00Z`), timeZone: 'UTC' };
};
const SUNDAY = at(4, '10:00', 'Serviciu de duminică');
await t.app.listen({ port: 8080, host: '127.0.0.1' });
// The full Chromium: the headless shell shows no notifications.
const browser = await chromium.launch({ channel: 'chromium' });

const keys = createECDH('prime256v1');
const SUBSCRIPTION = { endpoint: 'https://web.push.apple.com/stand-in', keys: { p256dh: keys.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
/** A phone; `answer` is what the person says to the browser's question. */
async function phone(locale: string, width: number, answer: 'granted' | 'denied' | null): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale });
  await context.addInitScript(
    ({ answer: said, sub }) => {
      if (said === null) {
        Reflect.deleteProperty(window, 'PushManager');
        return;
      }
      Object.defineProperty(Notification, 'permission', { get: () => sessionStorage.getItem('said') ?? 'default' });
      Notification.requestPermission = () => {
        sessionStorage.setItem('said', said);
        return Promise.resolve(said);
      };
      // Remembered over a reload, as the browser does.
      const made = (key: string): PushSubscription => {
        const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        return { endpoint: sub.endpoint, options: { applicationServerKey: bytes.buffer }, toJSON: () => sub } as unknown as PushSubscription;
      };
      PushManager.prototype.getSubscription = () => {
        const key = sessionStorage.getItem('subscribed');
        return Promise.resolve(key === null ? null : made(key));
      };
      PushManager.prototype.subscribe = (options) => {
        const key = options?.applicationServerKey as string;
        sessionStorage.setItem('subscribed', key);
        return Promise.resolve(made(key));
      };
    },
    { answer, sub: SUBSCRIPTION },
  );
  return context.newPage();
}
async function toWaiting(page: Page, language: string): Promise<void> {
  await page.goto(`${BASE}/maranata`);
  await page.locator(`.lv-lang[lang="${language}"]`).click();
  await page.locator('.lv--waiting').waitFor();
}
const noSidewaysScroll = async (page: Page): Promise<void> => {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sideways scroll');
};
/** After the page has faded in. */
const picture = async (page: Page, options: { path: string; fullPage?: boolean }): Promise<void> => {
  await page.waitForTimeout(900);
  await page.screenshot(options);
};
const subscribed = (): { language: string }[] => t.ctx.db.prepare('SELECT language FROM push_subscription').all() as { language: string }[];

try {
  // No program known, no push possible: the plain screen, nothing offered.
  const plain = await phone('en-US', 390, null);
  await toWaiting(plain, 'en');
  assert.equal(await plain.locator('.lv-heading').textContent(), 'No event has started yet');
  assert.equal(await plain.locator('.lv-program, .lv-notify').count(), 0);
  await plain.context().close();

  t.ctx.bridgeStore.setPrograms(pairing.id, [SUNDAY, at(7, '18:00', 'Seară de rugăciune')]);

  // The choose screen and the waiting screen; yes to the question, off again, on again after a reload.
  const ro = await phone('ro-RO', 390, 'granted');
  await ro.goto(`${BASE}/maranata`);
  await ro.locator('.lv-program').waitFor();
  await picture(ro, { path: `${OUT}/1-alege-limba-390.png`, fullPage: true });
  await toWaiting(ro, 'ro');
  assert.match((await ro.locator('.lv-program').textContent()) ?? '', /Următorul program.*10:00.*Serviciu de duminică/);
  const button = ro.locator('.lv-notify button');
  await button.waitFor();
  await noSidewaysScroll(ro);
  await picture(ro, { path: `${OUT}/2-asteptare-390.png` });
  await button.click();
  await ro.locator('.lv-notify__on').waitFor();
  assert.deepEqual(subscribed(), [{ language: 'ro' }]);
  await picture(ro, { path: `${OUT}/3-anunt-pornit-390.png` });
  await ro.reload();
  await ro.locator('.lv-notify__on').waitFor();

  // What the phone shows when the notice arrives (Chromium's own delivery to the worker).
  await ro.context().grantPermissions(['notifications'], { origin: BASE });
  const cdp = await ro.context().newCDPSession(ro);
  const registration = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const own = e.registrations.find((r) => r.scopeURL.startsWith(BASE) && !r.isDeleted);
      if (own) resolve(own.registrationId);
    });
  });
  await cdp.send('ServiceWorker.enable');
  const data = JSON.stringify({ title: 'Maranata Stavanger', body: 'Traducerea a început. Atinge ca să asculți.', url: '/maranata', icon: '/icons/icon-192.png' });
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: await registration, data });
  const shown = await ro.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready;
    for (let i = 0; i < 50; i++) {
      const [n] = await worker.getNotifications();
      if (n) return { title: n.title, body: n.body, url: (n.data as { url: string }).url };
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  });
  assert.deepEqual(shown, { title: 'Maranata Stavanger', body: 'Traducerea a început. Atinge ca să asculți.', url: '/maranata' });

  await ro.locator('.lv-notify button').click();
  await ro.locator('.lv-notify .sv-btn--primary:not([disabled])').waitFor();
  assert.deepEqual(subscribed(), []);
  await ro.context().close();

  // Right to left on a narrow phone, and "no" to the question.
  const ar = await phone('ar', 320, 'denied');
  await toWaiting(ar, 'ar');
  await ar.locator('.lv-notify button').waitFor();
  await noSidewaysScroll(ar);
  await picture(ar, { path: `${OUT}/4-araba-320.png` });
  await ar.locator('.lv-notify button').click();
  await ar.locator('.lv-notify').waitFor({ state: 'detached' });
  assert.deepEqual(subscribed(), []);
  await ar.context().close();
  console.log('next program and start notice: all good');
} finally {
  await browser.close();
  await t.app.close();
}
