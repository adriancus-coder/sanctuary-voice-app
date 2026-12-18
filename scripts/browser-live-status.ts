/**
 * LIVE-STATUS headless browser pass: the status card on the operator's Live
 * screen, at 390 px (phone) and 1280 px (desktop), against a real local LiveKit
 * server (so the microphone row and LiveKit's quality and WebRTC figures are
 * real), with the mock translation engine.
 *
 * Runs LiveKit (`LIVEKIT_SERVER`) on :7880 in dev mode, Sanctuary Voice
 * (in-memory database) on :8080 and Vite on :5173. Three phones listen (two in
 * English, one in Norwegian) over the real realtime channel; Google "closes"
 * the English session (1011) and it reconnects; the church is a demo with
 * 60 minutes a day. Then, for Owner and Operator at both widths: the card's
 * rows, "Detalii", the timeline, "Copiază" (read back from the clipboard), no
 * horizontal scroll. A Guest gets no card and 403 from /api/live/status.
 *
 *   LIVEKIT_SERVER=/path/livekit-server node scripts/browser-live-status.ts [out-dir]
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { WebSocket } from 'ws';
import { freshApp, listenerTicketParam } from '../src/server/test-support.ts';
import { hashPassword } from '../src/server/auth/password.ts';
import { MockEngine } from '../src/engine-test/mock-engine.ts';
import { FakeClock } from '../src/engine-test/fake-clock.ts';
import { MockTransport } from '../src/server/live/transport.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/live-status';
const LIVEKIT_SERVER = process.env['LIVEKIT_SERVER'] ?? 'livekit-server';
const SV = 'http://localhost:5173';
const LK_KEY = 'devkey';
const LK_SECRET = 'live-status-secret-0123456789abcdef';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
const PASSWORD = 'member-password-12';
mkdirSync(OUT, { recursive: true });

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
const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
const transport = new MockTransport();
const t = await freshApp(
  { PUBLIC_BASE_URL: SV, LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: LK_KEY, LIVEKIT_API_SECRET: LK_SECRET },
  { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } },
);
await t.app.listen({ port: 8080, host: '127.0.0.1' });
assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER })).statusCode, 201);
const church = t.ctx.churches.list()[0];
assert.ok(church);
t.ctx.churchLanguages.set(church.id, [{ code: 'en' }, { code: 'no' }, { code: 'ru' }]);
// A demo church with 60 minutes a day: the card shows the minutes.
t.ctx.db.prepare('INSERT INTO church_demo (church_id, demo_until, live_minutes_per_day) VALUES (?, ?, ?)').run(church.id, '2099-12-31', 60);
const hash = await hashPassword(PASSWORD);
t.ctx.accounts.create({ churchId: church.id, email: 'op@maranata.no', displayName: 'Ola Operator', role: 'operator', passwordHash: hash });
const guest = t.ctx.accounts.createFromAccount({ churchId: church.id, email: 'guest@maranata.no', displayName: 'Gina', sub: 'sub-gina' });
t.ctx.accounts.setPassword(guest.id, hash);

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
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, locale: 'ro-RO', timezoneId: 'Europe/Oslo', ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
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
const phones: WebSocket[] = [];
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
let lastPage: Page | null = null;
try {
  // ── Owner starts the service; phones listen; Google drops English once ──
  const owner = await signedIn(browser, OWNER.email, OWNER.password, 1280);
  lastPage = owner;
  await owner.getByRole('button', { name: 'Pornește traducerea' }).first().click();
  await owner.locator('.ls').waitFor();
  for (const [device, language] of [
    ['PHONE1', 'en'],
    ['PHONE2', 'en'],
    ['PHONE3', 'no'],
  ] as const) {
    const ws = new WebSocket(`ws://127.0.0.1:8080/api/live/ws?church=${church.slug}&role=listener&language=${language}&device=${device}${listenerTicketParam(t.ctx, church.slug, device)}`);
    await new Promise((resolve) => ws.once('open', resolve));
    phones.push(ws);
  }
  await waitFor('two streams', () => t.ctx.live.diagnostics(church.id).length === 2);
  const en = engine.opens.find((o) => o.target === 'en');
  assert.ok(en);
  en.emit({ type: 'audio', pcm: Buffer.alloc(4800), sampleRate: 24000 });
  en.emit({ type: 'drop', reason: 'closed by server (1011 Internal error)', code: 1011 });
  await new Promise((r) => setTimeout(r, 2100));
  en.emit({ type: 'reconnect' });
  const no = engine.opens.find((o) => o.target === 'no');
  no?.emit({ type: 'audio', pcm: Buffer.alloc(4800), sampleRate: 24000 });
  await owner.context().close();
  ok('service started by the owner, three phones listening (EN ×2, NO ×1), Google closed EN (1011) and it reconnected');

  for (const [who, email, password] of [
    ['owner', OWNER.email, OWNER.password],
    ['operator', 'op@maranata.no', PASSWORD],
  ] as const) {
    for (const width of [390, 1280]) {
      const tag = `${width < 600 ? 'telefon-390' : 'desktop-1280'}-${who}`;
      console.log(`\n${who} at ${String(width)} px`);
      const page = await signedIn(browser, email, password, width);
      lastPage = page;
      const card = page.locator('#tm-card-status');
      await card.waitFor();
      // First on this device: not sending yet, said in words.
      await card.locator('.ls-row', { hasText: 'nu trimite' }).first().waitFor();
      await page.getByRole('button', { name: 'Permite microfonul' }).first().click();
      // The microphone of this page goes to the real LiveKit room: its row and LiveKit's figures.
      await card.locator('.ls-row', { hasText: 'trimite, sunetul ajunge' }).waitFor({ timeout: 30_000 });
      await card.locator('.ls-row', { hasText: /Conexiunea la LiveKit(excelentă|bună)/ }).waitFor({ timeout: 30_000 });
      await card.locator('.ls-row', { hasText: 'Traducere EN' }).waitFor();
      await card.locator('.ls-row', { hasText: 'Traducere NO' }).waitFor();
      await card.locator('.ls-row', { hasText: '3 în total' }).waitFor();
      await card.locator('.ls-row', { hasText: 'din 60 minute folosite azi' }).waitFor();
      await card.locator('.ls-row', { hasText: 'aplicația de worship nu e conectată' }).waitFor();
      // Every row says its state in words and carries a mark, not only a colour.
      const rows = await card.locator('.ls-rows > .ls-row').count();
      const marks = await card.locator('.ls-rows > .ls-row .ls-mark .ls-sr').count();
      assert.equal(marks, rows, 'each row has a spoken tone');
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({ path: `${OUT}/${tag}-1-card.png` });
      ok('the card: microphone, LiveKit, EN and NO, listeners 3, songs, demo minutes; a mark and words on every row');

      await card.getByRole('button', { name: 'Detalii' }).click();
      await card.locator('.ls-lines li', { hasText: 'EN: Google a închis sesiunea (1011), reconectat în 2' }).waitFor();
      await card.locator('.ls-lines li', { hasText: 'Traducerea a pornit' }).waitFor();
      // The WebRTC figures arrive every 2 s.
      await card.locator('.ls-row__details li', { hasText: /Dus-întors: \d+ ms/ }).waitFor({ timeout: 15_000 });
      await card.locator('.ls-row__details li', { hasText: /Trimitere: \d+ kbit\/s/ }).waitFor({ timeout: 15_000 });
      const first = await card.locator('.ls-lines li').first().textContent();
      const lines = await card.locator('.ls-lines li').allTextContents();
      assert.ok(lines.length >= 5 && lines.length <= 30, `timeline has ${String(lines.length)} lines`);
      assert.equal(lines.at(-1)?.endsWith('Traducerea a pornit'), true, 'oldest last');
      await card.screenshot({ path: `${OUT}/${tag}-2-detalii.png` });
      ok(`"Detalii": figures per row and the timeline newest first (top: "${first ?? ''}")`);

      await card.getByRole('button', { name: 'Copiază' }).click();
      await card.getByRole('button', { name: 'Copiat' }).waitFor();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      const copiedLines = copied.split('\n');
      assert.match(copiedLines[0] ?? '', /^Maranata Stavanger: evenimente live, /);
      assert.deepEqual(copiedLines.slice(1), lines);
      ok('"Copiază" puts the heading and the same lines on the clipboard');

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `no horizontal scroll (${String(overflow)} px)`);
      ok('no horizontal scroll');
      await page.context().close();
    }
  }

  // ── Guest: no card, and the server refuses the figures ──
  console.log('\nguest at 390 px');
  const gpage = await signedIn(browser, 'guest@maranata.no', PASSWORD, 390);
  lastPage = gpage;
  await gpage.waitForLoadState('networkidle');
  await gpage.waitForTimeout(1000);
  assert.equal(await gpage.locator('.ls').count(), 0, 'no status card for a guest');
  const refused = await gpage.request.get(`${SV}/api/live/status`);
  assert.equal(refused.status(), 403);
  await gpage.screenshot({ path: `${OUT}/telefon-390-guest.png` });
  await gpage.context().close();
  ok('Guest: no status card, GET /api/live/status → 403');

  assert.deepEqual(pageErrors, [], 'no page errors');
  ok('no page errors');
  console.log(`\n${String(steps.length)} steps passed`);
} catch (err) {
  failed = true;
  console.error(err);
  await lastPage?.screenshot({ path: `${OUT}/failure.png` }).catch(() => undefined);
} finally {
  for (const ws of phones) ws.close();
  await browser.close();
  await t.app.close();
  for (const c of children) c.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
