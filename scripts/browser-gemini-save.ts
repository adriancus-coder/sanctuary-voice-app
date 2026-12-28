/**
 * GEMINI-SAVE headless browser pass, at 390 px (phone) and 1280 px (desktop):
 * the voice per language on the Live screen and no voice choice on a listener's
 * phone; what the team and the listener see after five minutes of silence and
 * when Google's credit is spent, with "Repornește"; the usage card in Setări,
 * the status card's row and the 80 % warning.
 *
 * A real local LiveKit server (`LIVEKIT_SERVER`) on :7880, Sanctuary Voice
 * (in-memory database, mock translation engine) on :8080, Vite on :5173.
 *
 *   LIVEKIT_SERVER=/path/livekit-server node scripts/browser-gemini-save.ts [out-dir]
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';
import { hashPassword } from '../src/server/auth/password.ts';
import { MockEngine } from '../src/engine-test/mock-engine.ts';
import { CLOSE_AFTER_SILENCE_MS } from '../src/server/live/silence.ts';
import { FakeClock } from '../src/engine-test/fake-clock.ts';
import { MockTransport } from '../src/server/live/transport.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/gemini-save';
const LIVEKIT_SERVER = process.env['LIVEKIT_SERVER'] ?? 'livekit-server';
const SV = 'http://localhost:5173';
const LK_KEY = 'devkey';
const LK_SECRET = 'gemini-save-secret-0123456789abcdef';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const PASSWORD = 'member-password-12';
mkdirSync(OUT, { recursive: true });

/** The server's clock, moved ahead by hand so that five minutes of silence take no time. */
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
const SPENT = 'Live connection closed before setup completed (code 1011): Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and bi';
const second = (value: number): Int16Array => new Int16Array(16_000).fill(value);
const noOverflow = async (page: Page, what: string): Promise<void> => {
  const px = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(px <= 0, `${what}: no horizontal scroll (${String(px)} px)`);
};
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
let lastPage: Page | null = null;
try {
  const desktop = await signedIn(browser, OWNER.email, OWNER.password, 1280);
  lastPage = desktop;
  await desktop.getByRole('button', { name: 'Pornește traducerea' }).first().click();
  await desktop.locator('.ls').waitFor();
  const operator = await signedIn(browser, 'op@maranata.no', PASSWORD, 390);
  await operator.locator('.ls').waitFor();

  // ── A listener in English ──
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-GB' });
  const phone = await phoneContext.newPage();
  phone.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  lastPage = phone;
  await phone.goto(`${SV}/${church.slug}`);
  await phone.locator('.lv-langs').getByText('English').first().click();
  await phone.locator('.lv--listen').waitFor();
  const confirm = phone.getByRole('button', { name: /headphones are on/i });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await waitFor('the English stream', () => t.ctx.live.diagnostics(church.id).some((d) => d.key === 'en' && d.state === 'running'));
  assert.equal(await phone.getByText(/voice of the translation|man.s voice/i).count(), 0);
  ok('the listener has no voice to choose');

  // ── 1. The operator chooses the voice of a language: one session, replaced ──
  lastPage = desktop;
  const tile = desktop.locator('.tm-langrow', { hasText: 'English' });
  await tile.locator('select').selectOption('Charon');
  await waitFor('the session in the new voice', () => engine.opens.length === 2 && engine.opens[0]?.closed === true && t.ctx.live.diagnostics(church.id)[0]?.voice === 'Charon');
  assert.equal(engine.opens.filter((o) => !o.closed).length, 1, 'one open session');
  lastPage = operator;
  await waitFor('the other team page follows', async () => (await operator.locator('.tm-langrow', { hasText: 'English' }).locator('select').inputValue()) === 'Charon');
  for (const [page, tag] of [[desktop, 'desktop'], [operator, 'telefon']] as const) {
    const card = page.locator('#tm-card-languages');
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: `${OUT}/${tag}-1-voce-pe-limba.png` });
    await noOverflow(page, tag);
  }
  ok('the voice per language: chosen on one page, seen on the other, one session only');

  // ── 4. Usage: two hours of English today, a price and a limit ──
  for (let i = 0; i < 120 * 60; i++) transport.pushMic(second(8000));
  assert.equal(t.ctx.engineUsage.view(church.id).today.minutes, 120);
  const settings = await signedIn(browser, OWNER.email, OWNER.password, 1280);
  lastPage = settings;
  await settings.goto(`${SV}/team/settings`);
  const usage = settings.locator('#usage');
  await usage.getByText('120 min').first().waitFor();
  await usage.getByLabel('Preț pe minut (USD)').fill('abc');
  await usage.getByRole('button', { name: 'Salvează' }).click();
  await usage.getByText('Scrie un număr mai mare ca zero').waitFor();
  await usage.getByLabel('Preț pe minut (USD)').fill('0,037');
  await usage.getByLabel('Avertizează-mă la atâtea minute pe lună').fill('140');
  await usage.getByRole('button', { name: 'Salvează' }).click();
  await usage.getByText('≈ 4,44 USD').first().waitFor();
  await usage.scrollIntoViewIfNeeded();
  await usage.screenshot({ path: `${OUT}/desktop-2-consum.png` });
  await noOverflow(settings, 'settings');
  await settings.setViewportSize({ width: 390, height: 844 });
  await usage.scrollIntoViewIfNeeded();
  await usage.screenshot({ path: `${OUT}/telefon-2-consum.png` });
  await noOverflow(settings, 'settings on a phone');
  const operatorSettings = await signedIn(browser, 'op@maranata.no', PASSWORD, 390);
  await operatorSettings.goto(`${SV}/team/settings`);
  await operatorSettings.locator('#usage').getByText('120 min').first().waitFor();
  assert.equal(await operatorSettings.locator('#usage input').count(), 0, 'the operator reads, the owner changes');
  ok('Setări → Consum: minutes, estimate, limit; a wrong number is refused; read-only for the operator');
  await operator.reload();
  lastPage = operator;
  await operator.locator('.tm-statusbar__alert', { hasText: '85 % din cele 140' }).waitFor();
  await operator.locator('.ls-row', { hasText: 'azi 120 min · ≈ 4,44 USD' }).waitFor();
  ok('the 80 % warning in the status bar and the usage row in the status card, for the operator');

  // ── 3. Five minutes without a voice ──
  ahead += CLOSE_AFTER_SILENCE_MS + 1000;
  pump();
  assert.equal(engine.opens.filter((o) => !o.closed).length, 0, 'every session closed');
  lastPage = phone;
  await phone.getByText('Waiting for the speaker').first().waitFor();
  await phone.screenshot({ path: `${OUT}/ascultator-3-asteptam.png` });
  lastPage = desktop;
  await desktop.locator('.tm-langrow', { hasText: 'English' }).getByText('așteptăm vorbitorul').waitFor();
  await desktop.locator('.ls-row', { hasText: 'închisă la liniște' }).waitFor();
  assert.equal(await desktop.locator('.tm-statusbar__alert', { hasText: 'Traducere căzută' }).count(), 0);
  transport.pushMic(second(8000));
  await phone.getByText('Waiting for the speaker').first().waitFor({ state: 'detached' });
  assert.equal(engine.opens.filter((o) => !o.closed).length, 1, 'open again at the next word');
  ok('silence: closed, "Așteptăm vorbitorul" for the listener, no alarm for the team; open again at the next word');

  // ── 5. Google's credit runs out ──
  engine.failOpens = SPENT;
  engine.opens.at(-1)?.emit({ type: 'drop', reason: 'closed by server (1011 Your prepayment credits are depleted.)', code: 1011 });
  const asked = engine.opens.length;
  await phone.getByText('The translation is paused for the moment').first().waitFor();
  await phone.screenshot({ path: `${OUT}/ascultator-4-oprita.png` });
  lastPage = phone;
  await phone.locator('label', { hasText: /show the text/i }).first().click();
  await phone.locator('.lv--read').getByText('The translation is paused for the moment').waitFor();
  await phone.screenshot({ path: `${OUT}/ascultator-5-citire-oprita.png` });
  for (const [page, tag] of [[desktop, 'desktop'], [operator, 'telefon']] as const) {
    lastPage = page;
    await page.locator('#tm-credits').getByText('Reîncarcă în Google AI Studio → Billing, apoi apasă Repornește.').waitFor();
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${tag}-3-credit.png` });
    await noOverflow(page, tag);
  }
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(engine.opens.length, asked, 'Google is not asked again by itself');
  lastPage = operator;
  await operator.getByRole('button', { name: 'Repornește', exact: true }).click();
  await operator.getByText('Google refuză încă').waitFor();
  assert.equal(engine.opens.length, asked + 1, 'asked once');
  engine.failOpens = null;
  await operator.getByRole('button', { name: 'Repornește', exact: true }).click();
  await operator.locator('#tm-credits').waitFor({ state: 'detached' });
  await desktop.locator('#tm-credits').waitFor({ state: 'detached' });
  await phone.getByText('The translation is paused for the moment').first().waitFor({ state: 'detached' });
  ok('credit spent: the message on both team pages, the listener told, no retry by itself; Repornește refused, then working');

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
