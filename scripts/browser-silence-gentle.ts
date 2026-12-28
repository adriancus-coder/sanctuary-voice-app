/**
 * SILENCE-GENTLE headless browser pass, at 390 px (phone) and 1280 px (desktop):
 * the owner chooses "Economie la liniște" in Setări → Consum and the operator
 * reads it; the status card says the mode and whether the gate is open, and its
 * timeline tells each change.
 *
 * A real local LiveKit server (`LIVEKIT_SERVER`) on :7880, Sanctuary Voice
 * (in-memory database, mock translation engine) on :8080, Vite on :5173.
 *
 *   LIVEKIT_SERVER=/path/livekit-server node scripts/browser-silence-gentle.ts [out-dir]
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';
import { hashPassword } from '../src/server/auth/password.ts';
import { MockEngine } from '../src/engine-test/mock-engine.ts';
import { FakeClock } from '../src/engine-test/fake-clock.ts';
import { MockTransport } from '../src/server/live/transport.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/silence-gentle';
const LIVEKIT_SERVER = process.env['LIVEKIT_SERVER'] ?? 'livekit-server';
const SV = 'http://localhost:5173';
const LK_KEY = 'devkey';
const LK_SECRET = 'silence-gentle-secret-0123456789abcdef';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const PASSWORD = 'member-password-12';
mkdirSync(OUT, { recursive: true });

/** The server's clock, moved ahead by hand so that a silence takes no time. */
const realNow = Date.now.bind(Date);
let ahead = 0;
Date.now = () => realNow() + ahead;
let pump: () => void = () => undefined;

const children: ChildProcess[] = [];
function started(cmd: string, args: string[], ready: RegExp): Promise<ChildProcess> {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error(`${cmd} did not start`));
    }, 60_000);
    const look = (d: Buffer): void => {
      if (ready.test(d.toString())) {
        clearTimeout(timer);
        done(child);
      }
    };
    child.stdout?.on('data', look);
    child.stderr?.on('data', look);
  });
}

await started(LIVEKIT_SERVER, ['--dev', '--keys', `${LK_KEY}: ${LK_SECRET}`], /starting LiveKit server|rtc\.portICERange|"portHttp"/);

const clock = new FakeClock();
const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 2, detectedLanguage: 'ro-RO' });
const transport = new MockTransport();
const t = await freshApp(
  { PUBLIC_BASE_URL: SV, LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: LK_KEY, LIVEKIT_API_SECRET: LK_SECRET },
  { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: (fn) => { pump = fn; return () => undefined; } } },
);
await t.app.listen({ port: 8080, host: '127.0.0.1' });
assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER })).statusCode, 201);
const church = t.ctx.churches.list()[0];
assert.ok(church);
t.ctx.churchLanguages.set(church.id, [{ code: 'en' }, { code: 'nb' }, { code: 'ru' }]);
const hash = await hashPassword(PASSWORD);
t.ctx.accounts.create({ churchId: church.id, email: 'op@maranata.no', displayName: 'Ola Operator', role: 'operator', passwordHash: hash });
await started('node_modules/.bin/vite', ['--port', '5173', '--strictPort'], /Local/);

const steps: string[] = [];
const ok = (what: string): void => {
  steps.push(what);
  console.log(`  ok  ${what}`);
};

async function waitFor(what: string, check: () => Promise<boolean> | boolean, ms = 20_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function signedIn(browser: Browser, email: string, password: string, width: number): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, locale: 'ro-RO', timezoneId: 'Europe/Oslo', ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  await context.grantPermissions(['clipboard-read', 'clipboard-write', 'microphone'], { origin: SV });
  const page = await context.newPage();
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  const res = await page.request.post(`${SV}/api/auth/sign-in`, { data: { email, password } });
  assert.equal(res.status(), 200, `sign-in ${email}`);
  await page.goto(`${SV}/team`);
  return page;
}

const pageErrors: string[] = [];
const second = (value: number): Int16Array => new Int16Array(16_000).fill(value);
const noOverflow = async (page: Page, what: string): Promise<void> => {
  const px = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(px <= 0, `${what}: no horizontal scroll (${String(px)} px)`);
};
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
/** Time passes with this on the microphone, second by second. */
const pass = (value: number, seconds: number): void => {
  for (let i = 0; i < seconds; i++) {
    ahead += 1000;
    transport.pushMic(second(value));
    pump();
  }
};
let failed = false;
let lastPage: Page | null = null;
try {
  const desktop = await signedIn(browser, OWNER.email, OWNER.password, 1280);
  lastPage = desktop;
  await desktop.getByRole('button', { name: 'Pornește traducerea' }).first().click();
  await desktop.locator('.ls').waitFor();
  await t.ctx.live.addConsumer(church.id, 'en', 'a', 'listener');
  const operator = await signedIn(browser, 'op@maranata.no', PASSWORD, 390);
  await operator.locator('.ls').waitFor();
  pass(8000, 3);
  for (const page of [desktop, operator]) {
    lastPage = page;
    await page.locator('.ls-row', { hasText: 'Ușor · poarta deschisă, sunetul se trimite' }).waitFor();
  }
  ok('light by default, the gate open: in the status card of the owner and the operator');

  pass(1, 12);
  for (const page of [desktop, operator]) {
    lastPage = page;
    await page.locator('.ls-row', { hasText: 'Ușor · poarta închisă, așteptăm vocea' }).waitFor();
  }
  await operator.locator('.ls').screenshot({ path: `${OUT}/telefon-1-poarta-inchisa.png` });
  pass(8000, 3);
  for (const [page, tag] of [[desktop, 'desktop'], [operator, 'telefon']] as const) {
    lastPage = page;
    await page.locator('.ls-row', { hasText: 'poarta deschisă' }).waitFor();
    await page.locator('.ls-toggle').click();
    await page.locator('.ls-lines').getByText('10 s de liniște: sunetul nu se mai trimite, se păstrează ultimele 3 s').waitFor();
    await page.locator('.ls-lines').getByText('Sunetul se trimite din nou după').waitFor();
    await page.locator('.ls').screenshot({ path: `${OUT}/${tag}-2-stare-live.png` });
    await noOverflow(page, tag);
  }
  ok('closed after 10 s of silence and opened at the next word: the row and the timeline');

  const settings = await signedIn(browser, OWNER.email, OWNER.password, 1280);
  lastPage = settings;
  await settings.goto(`${SV}/team/settings`);
  const usage = settings.locator('#usage');
  const select = usage.getByLabel('Economie la liniște');
  await select.waitFor();
  assert.equal(await select.inputValue(), 'light');
  for (const [mode, hint] of [['normal', 'După 5 s de liniște'], ['off', 'Sunetul se trimite mereu, și liniștea']] as const) {
    await select.selectOption(mode);
    await usage.getByText(hint).waitFor();
    await usage.getByText('Salvat').waitFor();
    await waitFor(`the setting ${mode}`, () => t.ctx.churchSettings.get(church.id).silenceMode === mode);
  }
  lastPage = desktop;
  await desktop.locator('.ls-row', { hasText: 'Oprit · sunetul se trimite mereu' }).waitFor();
  await select.selectOption('light');
  await waitFor('the setting light', () => t.ctx.churchSettings.get(church.id).silenceMode === 'light');
  lastPage = settings;
  await usage.scrollIntoViewIfNeeded();
  await usage.screenshot({ path: `${OUT}/desktop-3-setari.png` });
  await settings.setViewportSize({ width: 390, height: 844 });
  await usage.screenshot({ path: `${OUT}/telefon-3-setari.png` });
  await noOverflow(settings, 'settings on a phone');
  ok('Setări → Consum: the owner chooses, saved at once, the running translation follows');

  const reader = await signedIn(browser, 'op@maranata.no', PASSWORD, 390);
  lastPage = reader;
  await reader.goto(`${SV}/team/settings`);
  await reader.locator('#silence-saving').getByText('Ușor').waitFor();
  assert.equal(await reader.locator('#usage select').count(), 0);
  await reader.locator('#usage').screenshot({ path: `${OUT}/telefon-4-operator.png` });
  ok('the operator reads it and cannot change it');

  assert.deepEqual(pageErrors, [], 'no page errors');
  ok('no page errors');
  console.log(`\n${String(steps.length)} steps passed`);
} catch (err) {
  failed = true;
  console.error(err);
  await lastPage?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  await t.app.close();
  for (const c of children) c.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
