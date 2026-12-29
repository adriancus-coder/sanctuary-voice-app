/**
 * LISTENER-FEEL headless browser pass over the participant page on a phone:
 * every screen in pictures, then how the sheets move (drag, flick, let go,
 * catch in mid-air, reduced motion) and that a tapped language stays put.
 *
 * The server is real (in-memory database); the realtime channel is played by
 * this script and LiveKit is a stand-in, so no sound is involved.
 *
 *   node scripts/browser-listener-feel.ts [out-dir] [--pictures]   (ports 8080 and 5173 free)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page, WebSocketRoute } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/listener-feel';
const PICTURES_ONLY = process.argv.includes('--pictures');
const SV = 'http://localhost:5173';
mkdirSync(OUT, { recursive: true });

const t = await freshApp({ PUBLIC_BASE_URL: SV, LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'devkey', LIVEKIT_API_SECRET: 'listener-feel-secret-0123456789abcdef' });
const church = t.ctx.churches.create({ name: 'Maranata Stavanger', slug: 'maranata' });
t.ctx.churchLanguages.set(church.id, [{ code: 'ro' }, { code: 'nb' }, { code: 'en' }, { code: 'ar' }, { code: 'uk' }, { code: 'es' }]);
await t.app.listen({ port: 8080, host: '127.0.0.1' });
const vite = spawn('node_modules/.bin/vite', ['--port', '5173', '--strictPort'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise<void>((done) => {
  vite.stdout.on('data', (d: Buffer) => {
    if (d.toString().includes('Local')) done();
  });
});

const LIVEKIT_STUB = `
export class Room { remoteParticipants = new Map(); on() { return this; } async connect() {} async disconnect() {} removeAllListeners() { return this; } }
export const RoomEvent = new Proxy({}, { get: (_, k) => String(k) });
export const Track = { Kind: { Audio: 'audio', Video: 'video' }, Source: {} };
export default {};
`;

const TEXT: Record<string, string[]> = {
  ro: ['Dumnezeu nu ne cere să fim puternici înainte să venim la El.', 'Ne cheamă așa cum suntem, cu toată oboseala noastră,', 'și ne dă odihnă pentru sufletele noastre.'],
  ar: ['لا يطلب الله منا أن نكون أقوياء قبل أن نأتي إليه.', 'يدعونا كما نحن بكل تعبنا،', 'ويعطينا راحة لنفوسنا.'],
};

interface Phone {
  readonly page: Page;
  send(message: unknown): void;
}

async function openPhone(browser: Browser, options: { lang: string; width: number; reduced?: boolean; text?: boolean; choose?: boolean }): Promise<Phone> {
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.width < 360 ? 640 : 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: options.lang,
    ...(options.reduced === true ? { reducedMotion: 'reduce' as const } : {}),
  });
  await context.route('**/deps/livekit-client.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: LIVEKIT_STUB }));
  const page = await context.newPage();
  page.on('pageerror', (err) => {
    console.error('page error:', err);
    process.exitCode = 1;
  });
  // Headless Chromium has nothing to play: the player says it plays as soon as it is asked to.
  await page.addInitScript(
    ([lang, text, choose]) => {
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        this.dispatchEvent(new Event('playing'));
        return Promise.resolve();
      };
      HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
        this.dispatchEvent(new Event('pause'));
      };
      if (choose !== true) localStorage.setItem('sv.listener.maranata', JSON.stringify({ language: lang, text: text === true }));
    },
    [options.lang, options.text ?? false, options.choose ?? false] as const,
  );
  let socket: WebSocketRoute | null = null;
  await page.routeWebSocket('**/api/live/ws*', (ws) => {
    socket = ws;
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { t: string; c?: number };
      if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: m.c, s: Date.now() }));
    });
    ws.send(JSON.stringify({ t: 'hello', deviceCode: 'K7M2', language: options.lang }));
    ws.send(JSON.stringify({ t: 'state', service: { running: true, source: 'nb', streams: [{ language: options.lang, active: true, muted: false }], languages: [{ language: options.lang, active: true, muted: false }] } }));
  });
  await page.goto(`${SV}/maranata`);
  return {
    page,
    send(message) {
      assert.ok(socket, 'the realtime channel is open');
      socket.send(JSON.stringify(message));
    },
  };
}

function speak(phone: Phone, lang: string): void {
  const lines = TEXT[lang] ?? [];
  lines.forEach((text, i) => {
    phone.send({ t: 'text', language: lang, text, final: i < lines.length - 1, entry: i + 1 });
  });
}

const settle = (page: Page, ms = 700): Promise<void> => page.waitForTimeout(ms);
async function noSidewaysScroll(page: Page, what: string): Promise<void> {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${what}: sideways scroll`);
}

async function play(page: Page): Promise<void> {
  await page.locator('.sv-round').click();
  const confirm = page.locator('.lv-hpconfirm .sv-btn--primary');
  await confirm.waitFor();
  await confirm.click();
  await page.locator('.lv-hpconfirm').waitFor({ state: 'detached' });
}

async function pictures(browser: Browser, lang: string, width: number): Promise<void> {
  const shot = async (page: Page, name: string): Promise<void> => {
    await settle(page);
    await noSidewaysScroll(page, name);
    await page.screenshot({ path: `${OUT}/${lang}-${String(width)}-${name}.png` });
  };
  const first = await openPhone(browser, { lang, width, choose: true });
  await first.page.locator('.lv-langs').waitFor();
  await shot(first.page, '1-limbi');
  await first.page.context().close();

  const phone = await openPhone(browser, { lang, width });
  const { page } = phone;
  await page.locator('.lv--listen').waitFor();
  await page.locator('.sv-round').click();
  await page.locator('.lv-hpconfirm').waitFor();
  await shot(page, '2-casti');
  await page.locator('.lv-hpconfirm .sv-btn--primary').click();
  await page.locator('.lv-hpconfirm').waitFor({ state: 'detached' });
  speak(phone, lang);
  await shot(page, '3-ascultare');
  await page.locator('.lv-bottombar .sv-btn').click();
  await page.locator('.lv-help').waitFor();
  await shot(page, '4-ajutor');
  await page.context().close();

  const reading = await openPhone(browser, { lang, width, text: true });
  await reading.page.locator('.lv--read').waitFor();
  await play(reading.page);
  speak(reading, lang);
  await shot(reading.page, '5-citire');
  await reading.page.locator('.lv-optionsbtn').click();
  await shot(reading.page, '6-optiuni');
  await reading.page.context().close();
}

/** How far the open sheet is from its place, px (0 = fully open). */
const offset = (page: Page): Promise<number> => page.locator('.lv-help__box').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m42);
const top = (page: Page): Promise<number> => page.locator('.lv-help__box').evaluate((el) => el.getBoundingClientRect().top);

async function sheetMoves(browser: Browser): Promise<void> {
  const { page } = await openPhone(browser, { lang: 'ro', width: 390, text: true });
  await page.locator('.lv--read').waitFor();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number, x = 195): Promise<unknown> => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const open = async (): Promise<number> => {
    await page.locator('.lv-optionsbtn').click();
    await settle(page, 900);
    assert.equal(await offset(page), 0, 'open: the sheet rests in its place');
    return (await top(page)) + 30;
  };
  const drag = async (from: number, by: number, steps: number, pauseMs: number, x = 195): Promise<void> => {
    await touch('touchStart', from, x);
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', from + (by * i) / steps, x);
      await page.waitForTimeout(pauseMs);
    }
  };

  // Follows the finger one to one (less the few px it takes to be sure).
  let y = await open();
  await drag(y, 100, 10, 16);
  const held = await offset(page);
  assert.ok(held >= 88 && held <= 100, `held at ${String(held)}`);
  // Held still, then let go early: back to its place.
  await page.waitForTimeout(200);
  await touch('touchEnd', 0);
  await settle(page, 800);
  assert.equal(await offset(page), 0, 'let go early: back');

  // Pulled up: gives way, a little, and comes back.
  await drag(y, -120, 10, 16);
  const pulled = await offset(page);
  assert.ok(pulled < 0 && pulled > -80, `pulled up to ${String(pulled)}`);
  await touch('touchEnd', 0);
  await settle(page, 900);
  assert.equal(await offset(page), 0, 'pulled up: back');

  // A short quick flick throws it away.
  await drag(y, 70, 4, 8);
  await touch('touchEnd', 0);
  await page.locator('.lv-help').waitFor({ state: 'detached', timeout: 1500 });

  // Closing, caught in mid-air, and pushed back up.
  y = await open();
  await page.locator('.lv-help__top button').click();
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.lv-help__box') as Element).transform).m42 > 25);
  const at = Math.min((await top(page)) + 160, 830);
  await touch('touchStart', at);
  const caught = await offset(page);
  await page.waitForTimeout(150);
  assert.equal(await offset(page), caught, 'caught: it stays under the finger');
  for (let i = 1; i <= 5; i++) {
    await touch('touchMove', at - i * 20);
    await page.waitForTimeout(12);
  }
  await touch('touchEnd', 0);
  await settle(page, 900);
  assert.equal(await offset(page), 0, 'caught while closing: open again');

  // A drag that starts on the close button and comes back does not press it.
  const x = await page.locator('.lv-help__top button').boundingBox();
  assert.ok(x);
  await drag(x.y + 20, 40, 5, 16, x.x + 20);
  await page.waitForTimeout(200);
  await touch('touchEnd', 0);
  await settle(page, 800);
  assert.equal(await page.locator('.lv-help').count(), 1, 'a drag over the close button is not a tap');

  // From the options to the help: the help is there, the options are gone, the focus is in the help.
  await page.locator('.lv-options__foot .sv-btn').click();
  await page.locator('.lv-options').waitFor({ state: 'detached' });
  await settle(page, 600);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'lv-help-title');
  await page.locator('.lv-help__top button').last().click();
  await page.locator('.lv-help').waitFor({ state: 'detached' });
  await page.context().close();
}

/** Reduced motion: the sheet is there at once and gone at once. */
async function quietSheet(browser: Browser): Promise<void> {
  const { page } = await openPhone(browser, { lang: 'ro', width: 390, text: true, reduced: true });
  await page.locator('.lv-optionsbtn').click();
  await page.locator('.lv-help').waitFor();
  assert.equal(await offset(page), 0);
  await page.locator('.lv-help__top button').click();
  assert.equal(await page.locator('.lv-help').count(), 0);
  await page.context().close();
}

/** A tapped language lights up where it is and says it is being fetched. */
async function tileStays(browser: Browser): Promise<void> {
  const { page } = await openPhone(browser, { lang: 'ro', width: 390, choose: true });
  await page.route('**/listen', async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.continue();
  });
  const tile = page.locator('.lv-lang', { hasText: 'Español' });
  const before = await tile.boundingBox();
  await tile.click();
  await page.locator('.lv-lang.is-asked').waitFor();
  await settle(page, 450);
  assert.deepEqual(await tile.boundingBox(), before, 'the tapped tile stays where it was');
  assert.equal(await tile.getAttribute('aria-busy'), 'true');
  await page.locator('.lv--listen').waitFor();
  await page.context().close();
}

/** While the translation plays, nothing on the screen is laid out again. */
async function barsHoldStill(browser: Browser): Promise<void> {
  const { page } = await openPhone(browser, { lang: 'ro', width: 390 });
  await play(page);
  await page.locator('.lv-stage.is-playing').waitFor();
  await settle(page, 1000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const layouts = async (): Promise<number> => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount')?.value ?? 0;
  const from = await layouts();
  await page.waitForTimeout(2000);
  const count = (await layouts()) - from;
  console.log(`  layouts in 2 s of playing: ${String(count)}`);
  assert.ok(count < 10, `${String(count)} layouts in 2 s`);
  await page.context().close();
}

const browser = await chromium.launch();
try {
  await Promise.all([pictures(browser, 'ro', 390), pictures(browser, 'ar', 320)]);
  console.log('pictures: ok');
  if (!PICTURES_ONLY) {
    await Promise.all([sheetMoves(browser), quietSheet(browser), tileStays(browser), barsHoldStill(browser)]);
    console.log('motion: ok');
  }
} finally {
  await browser.close();
  vite.kill();
  await t.app.close();
}
process.exit();
