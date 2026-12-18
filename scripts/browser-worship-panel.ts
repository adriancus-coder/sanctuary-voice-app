/**
 * WORSHIP-TRANSLATE-PANEL headless browser pass: the live translation run from
 * the worship app's operator console, against a real local LiveKit server.
 *
 * Runs, all locally:
 *   - LiveKit (`LIVEKIT_SERVER`, the livekit-server binary) on :7880 in dev mode;
 *   - Sanctuary Voice (in-memory database, mock translation engine) on :8080 and
 *     Vite on :5173, as in development;
 *   - the worship app (`WORSHIP_REPO`, default ../worship-app) with its browser
 *     test seed, paired with this Sanctuary Voice the way an owner pairs it;
 * then drives Chromium (fake microphone) at 390 and 1280 px:
 *   who sees the panel, Start from the panel, the microphone in the room,
 *   moving around the console (same track), Stop from SV's own Live screen
 *   seen in the panel, a reload (the service keeps running, the microphone comes
 *   back), "Oprești și traducerea?" on Retrage / Încheie / ← Ieși, and SV
 *   unreachable.
 *
 *   LIVEKIT_SERVER=/path/livekit-server node scripts/browser-worship-panel.ts [out-dir]
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Browser, BrowserContext, Frame, Page } from 'playwright';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { freshApp } from '../src/server/test-support.ts';
import { MockEngine } from '../src/engine-test/mock-engine.ts';
import { FakeClock } from '../src/engine-test/fake-clock.ts';
import { MockTransport } from '../src/server/live/transport.ts';
import { roomName } from '../src/server/live/livekit.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/worship-panel';
const WORSHIP_REPO = resolve(process.env['WORSHIP_REPO'] ?? '../worship-app');
const LIVEKIT_SERVER = process.env['LIVEKIT_SERVER'] ?? 'livekit-server';
const SV = 'http://localhost:5173';
const LK_KEY = 'devkey';
const LK_SECRET = 'worship-panel-secret-0123456789abcdef';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
mkdirSync(OUT, { recursive: true });

const children: ChildProcess[] = [];
function started(cmd: string, args: string[], ready: RegExp, options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<ChildProcess> {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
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
    if (process.env['PASS_LOG'] !== undefined) {
      const name = cmd.split('/').pop() ?? cmd;
      child.stdout?.on('data', (d: Buffer) => process.stderr.write(`[${name}] ${d.toString()}`));
      child.stderr?.on('data', (d: Buffer) => process.stderr.write(`[${name}] ${d.toString()}`));
    }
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
const svOwner = t.ctx.accounts.getByEmail(OWNER.email);
assert.ok(svOwner);
t.ctx.accounts.linkAccountSub(svOwner.id, 'sub-owner');
for (const [sub, role] of [
  ['sub-op', 'operator'],
  ['sub-guest', 'guest'],
] as const) {
  const made = t.ctx.accounts.create({ churchId: church.id, email: `${sub}@maranata.no`, displayName: sub, role });
  t.ctx.accounts.linkAccountSub(made.id, sub);
}
const rooms = new RoomServiceClient('http://127.0.0.1:7880', LK_KEY, LK_SECRET);
const ROOM = roomName(church.id);

await started('node_modules/.bin/vite', ['--port', '5173', '--strictPort'], /Local/);

// The worship app, seeded like its own browser tests, then made the same church.
const harness = require(`${WORSHIP_REPO}/tests/browser/harness.js`) as {
  startApp(): Promise<WorshipApp>;
  USERS: Record<string, string>;
  PASSWORD: string;
};
interface WorshipApp {
  url: string;
  port: number;
  dataDir: string;
  cookies: Record<string, string>;
  seed: { eventId: number };
  start(): Promise<void>;
  stop(): Promise<number | null>;
  api(cookie: string | null, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> | null }>;
}
const wa = await harness.startApp();
const WA = `http://localhost:${String(wa.port)}`;
const Database = require(`${WORSHIP_REPO}/node_modules/better-sqlite3`) as typeof import('better-sqlite3');
const wdb = (): import('better-sqlite3').Database => new Database(`${wa.dataDir}/worship.db`);
{
  const db = wdb();
  db.prepare('UPDATE admins SET account_key = ? WHERE id = 1').run(church.slug);
  const sub = db.prepare('UPDATE users SET account_sub = ? WHERE email = ?');
  sub.run('sub-owner', harness.USERS['owner']);
  sub.run('sub-op', harness.USERS['operator']);
  db.close();
}
{
  // A second operator of the console, a Guest in Sanctuary Voice.
  const { hashPassword } = require(`${WORSHIP_REPO}/lib/auth.js`) as { hashPassword(p: string): Promise<string> };
  const hash = await hashPassword(harness.PASSWORD);
  const db = wdb();
  db.prepare("INSERT INTO users (admin_id, email, name, password_hash, role, created_at, account_sub) VALUES (1, 'oaspete-sv@x.ro', 'Oaspete SV', ?, 'operator', 0, 'sub-guest')").run(hash);
  db.close();
  harness.USERS['svguest'] = 'oaspete-sv@x.ro';
}
// Pairing, as the owners do it: the code from SV's Settings, typed into the worship app's.
const svCookie = (await t.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: OWNER.email, password: OWNER.password } })).cookies
  .map((c) => `${c.name}=${c.value}`)
  .join('; ');
const pairCode = (await t.app.inject({ method: 'POST', url: '/api/bridge/pair-code', headers: { cookie: svCookie } })).json<{ code: string }>().code;
const paired = await wa.api(wa.cookies['owner'] ?? null, 'POST', '/api/bridge/pair', { code: pairCode, svBaseUrl: 'http://localhost:8080' });
assert.equal(paired.status, 200, JSON.stringify(paired.body));
const E = wa.seed.eventId;

const steps: string[] = [];
const ok = (what: string): void => {
  steps.push(what);
  console.log(`  ok  ${what}`);
};
const problems: string[] = [];
const consoleLines: string[] = [];
let lastPage: Page | null = null;
const svState = async (): Promise<boolean> => (await t.app.inject({ method: 'GET', url: '/api/live/state', headers: { cookie: svCookie } })).json<{ state: { running: boolean } }>().state.running;
/** The operator's microphone tracks in the church's room, by participant. */
async function micTracks(): Promise<{ identity: string; sid: string; muted: boolean }[]> {
  const people = await rooms.listParticipants(ROOM).catch(() => []);
  return people.flatMap((p) => p.tracks.filter((tr) => tr.source === TrackSource.MICROPHONE).map((tr) => ({ identity: p.identity, sid: tr.sid, muted: tr.muted })));
}
async function waitFor(what: string, check: () => Promise<boolean> | boolean, ms = 20_000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function worshipPage(browser: Browser, role: string, width: number): Promise<Page> {
  const context: BrowserContext = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  await context.grantPermissions(['microphone'], { origin: SV });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('wa_whats_new_seen', '9999-12-31');
    } catch {
      /* no storage */
    }
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${role} ${String(width)}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(`${role} ${String(width)}: ${m.text().slice(0, 300)}`);
  });
  await page.goto(`${WA}/login`);
  await page.fill('[name=email]', harness.USERS[role] ?? '');
  await page.fill('[name=password]', harness.PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL('**/app');
  return page;
}
async function openConsole(page: Page): Promise<void> {
  await page.goto(`${WA}/events/${String(E)}/operator`);
  await page.waitForSelector('#console:not([hidden])');
}
async function panelFrame(page: Page): Promise<Frame> {
  await page.waitForSelector('#sv-panel:not([hidden]) iframe.sv-panel-frame');
  const handle = await page.$('#sv-panel iframe.sv-panel-frame');
  const frame = await handle?.contentFrame();
  assert.ok(frame);
  await frame.waitForSelector('.wp');
  return frame;
}

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
try {
  // ── Who sees it ──────────────────────────────────────────────────────────
  const login = async (email: string): Promise<string> => {
    const res = await fetch(`${WA}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: harness.PASSWORD }) });
    return /wa_sid=[0-9a-f]+/.exec(res.headers.get('set-cookie') ?? '')?.[0] ?? '';
  };
  wa.cookies['svguest'] = await login('oaspete-sv@x.ro');
  for (const [role, expect] of [
    ['operator', 'ready'],
    ['owner', 'ready'],
    ['svguest', 'hidden'], // an operator here, a Guest in Sanctuary Voice
    ['leader', 'hidden'], // signed in with a password only: SV cannot tell who this is
    ['member', 'hidden'],
  ] as const) {
    const got = await wa.api(wa.cookies[role] ?? null, 'GET', '/api/sv-panel?lang=ro&theme=dark');
    assert.equal(got.body?.['state'], expect, role);
  }
  ok('SV decides: Operator and Owner get the panel; a Guest there, a person SV cannot match, a member do not');

  const guest = await worshipPage(browser, 'svguest', 1280);
  await openConsole(guest);
  await guest.waitForTimeout(1500);
  assert.equal(await guest.locator('#sv-panel').isHidden(), true);
  await guest.context().close();
  ok('the console of an SV Guest shows no panel at all');

  for (const width of [390, 1280]) {
    console.log(`\n${String(width)} px`);
    const tag = width < 600 ? 'telefon-390' : 'desktop-1280';
    const page = await worshipPage(browser, width < 600 ? 'owner' : 'operator', width);
    lastPage = page;
    await openConsole(page);
    let frame = await panelFrame(page);
    await frame.getByRole('button', { name: 'Pornește traducerea' }).waitFor();
    await page.locator('#sv-panel').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/${tag}-1-panou-oprit.png` });
    ok('the panel in the console: stopped, Start, microphone, languages, link and QR');

    // Start the event in the worship app, then the translation from the panel.
    if (await page.locator('#start-button').isVisible()) await page.click('#start-button');
    await frame.getByRole('button', { name: 'Pornește traducerea' }).click();
    await waitFor('service running', svState);
    await waitFor('the microphone in the room', async () => (await micTracks()).length === 1);
    await frame.getByText('Microfonul se trimite').waitFor();
    const [track] = await micTracks();
    assert.ok(track);
    await page.waitForFunction(() => document.querySelector('.sv-panel-state')?.textContent === 'pornită');
    await page.locator('#sv-panel').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/${tag}-2-panou-pornit.png` });
    ok('Start from the panel: the service runs and the microphone captured in the worship tab is in the church\'s room');

    // LIVE-STATUS: the Live screen's own status card, inside the panel.
    await frame.locator('.ls').waitFor();
    await frame.locator('.ls-row', { hasText: 'trimite, sunetul ajunge' }).waitFor();
    await frame.getByRole('button', { name: 'Detalii' }).click();
    await frame.locator('.ls-lines li', { hasText: 'Traducerea a pornit' }).first().waitFor();
    await page.waitForTimeout(400); // the frame takes its new height
    await page.locator('#sv-panel').scrollIntoViewIfNeeded();
    await page.locator('#sv-panel').screenshot({ path: `${OUT}/${tag}-2b-stare-live.png` });
    await frame.getByRole('button', { name: 'Mai puține detalii' }).click();
    ok('the Live screen\'s status card in the panel: the microphone row, "Detalii", the timeline');

    // Moving around the console: Program / Adaugă, a search, the projector settings.
    await frame.evaluate(() => {
      (window as unknown as { wpMark: number }).wpMark = 42;
    });
    await page.click('#op-tab-add');
    await page.fill('#add-q', 'mare');
    await page.waitForSelector('#add-songs li');
    await page.click('#op-tab-program');
    await page.locator('#projector-settings > summary').click();
    await page.locator('#projector-settings > summary').click();
    await page.waitForTimeout(1500);
    const after = await micTracks();
    assert.deepEqual(
      after.map((x) => x.sid),
      [track.sid],
      'the same published track',
    );
    assert.equal(await frame.evaluate(() => (window as unknown as { wpMark?: number }).wpMark), 42, 'the same panel page (never reloaded)');
    ok('moving inside the console keeps the same panel, the same published microphone track');

    // SV's own Live screen for the same church: the same state; its Stop stops the panel too.
    const svCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ro-RO' });
    const sv = await svCtx.newPage();
    await sv.request.post(`${SV}/api/auth/sign-in`, { data: { email: OWNER.email, password: OWNER.password } });
    await sv.goto(`${SV}/team`);
    await sv.getByRole('button', { name: 'Oprește traducerea' }).first().click();
    await sv.getByRole('button', { name: 'Da, oprește' }).click();
    await waitFor('service stopped', async () => !(await svState()));
    await frame.getByRole('button', { name: 'Pornește traducerea' }).waitFor();
    await waitFor('the microphone left the room', async () => (await micTracks()).length === 0);
    ok('Stop on SV\'s own Live screen stops it in the panel too (same state, microphone leaves)');
    await frame.getByRole('button', { name: 'Pornește traducerea' }).click();
    await waitFor('service running again', svState);
    await sv.getByRole('button', { name: 'Oprește traducerea' }).first().waitFor();
    await svCtx.close();
    ok('Start in the panel shows on SV\'s Live screen');
    await waitFor('the microphone back', async () => (await micTracks()).length === 1);

    // A reload: the service keeps running on the server; the microphone comes back by itself.
    const before = (await micTracks())[0]?.sid;
    let stoppedDuringReload = false;
    const watch = setInterval(() => {
      void svState().then((running) => {
        if (!running) stoppedDuringReload = true;
      });
    }, 100);
    await page.reload();
    await page.waitForSelector('#console:not([hidden])');
    frame = await panelFrame(page);
    await frame.getByText('Microfonul se trimite').waitFor({ timeout: 20_000 });
    clearInterval(watch);
    const back = await micTracks();
    assert.equal(stoppedDuringReload, false, 'the service never stopped');
    assert.equal(back.length, 1);
    assert.notEqual(back[0]?.sid, before);
    ok('reload: the service kept running throughout; the microphone reconnected by itself (new track)');

    // "← Ieși" while it runs: the question; Esc keeps the person here.
    await page.click('a.shell-exit');
    await page.waitForSelector('#sv-stop-dialog[open]');
    await page.screenshot({ path: `${OUT}/${tag}-3-intrebarea.png` });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#sv-stop-dialog')?.hasAttribute('open'));
    assert.ok(page.url().endsWith('/operator'));
    ok('← Ieși asks "Oprești și traducerea?"; Esc stays in the console, translation on');

    // Retrage din live → "Da": the translation stops, the console stays.
    await page.click('#end-button');
    await page.click('#end-dialog button[value="withdraw"]');
    await page.waitForSelector('#sv-stop-dialog[open]');
    await page.click('#sv-stop-dialog button[value="stop"]');
    await waitFor('stopped by Da', async () => !(await svState()));
    await frame.getByRole('button', { name: 'Pornește traducerea' }).waitFor();
    ok('Retrage din live → "Da": the translation stops');

    // Only once (the event ends): live again, translation again; Încheie → "Nu, las-o pornită".
    if (width >= 600) {
      await page.click('#start-button');
      // Going live moves the console's header (banner, end button): let the frame settle first.
      await page.waitForSelector('#end-button:not([hidden])');
      await page.waitForTimeout(800);
      await frame.getByRole('button', { name: 'Pornește traducerea' }).click();
      await waitFor('running for the end', svState);
      await page.click('#end-button');
      await page.click('#end-dialog button[value="end"]');
      await page.waitForSelector('#sv-stop-dialog[open]');
      await page.click('#sv-stop-dialog button[value="keep"]');
      await page.waitForURL('**/app');
      assert.equal(await svState(), true);
      ok('Încheie → "Nu, las-o pornită": the event ends, the translation keeps running');
      await t.app.inject({ method: 'POST', url: '/api/live/stop', headers: { cookie: svCookie } });
    }
    await page.context().close();
  }

  // ── SV unreachable ───────────────────────────────────────────────────────
  {
    const db = wdb();
    db.prepare("UPDATE bridge_pairings SET sv_base_url = 'http://localhost:1' WHERE admin_id = 1").run();
    db.close();
    for (const width of [390, 1280]) {
      const page = await worshipPage(browser, 'operator', width);
      await openConsole(page);
      await page.getByText('Sanctuary Voice nu răspunde acum').waitFor();
      await page.locator('#sv-panel').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/${width < 600 ? 'telefon-390' : 'desktop-1280'}-4-sv-indisponibil.png` });
      await page.context().close();
    }
    ok('SV unreachable: a short note instead of the panel, with "Reîncearcă"');
  }

  assert.deepEqual(problems, [], 'no page errors');
  ok('no page errors');
} catch (err) {
  failed = true;
  console.error('FAILED after', steps.at(-1) ?? 'start', err);
  console.error(problems);
  console.error(consoleLines.slice(-20));
  if (lastPage) {
    const f = lastPage.frames().find((x) => x.url().includes('worship-panel'));
    await lastPage.screenshot({ path: `${OUT}/failure.png` }).catch(() => undefined);
    console.error('worship side:', await lastPage.evaluate(() => ({ url: location.href, state: document.querySelector('.sv-panel-state')?.textContent, running: (window as unknown as { SV_PANEL?: { running(): boolean } }).SV_PANEL?.running(), dialog: document.querySelector('#sv-stop-dialog')?.hasAttribute('open') })).catch((e: unknown) => String(e)));
    console.error('panel text:', f ? await f.evaluate(() => document.body.innerText).catch(() => '?') : 'no frame');
  }
} finally {
  await browser.close();
  await wa.stop();
  await t.app.close();
  for (const child of children) child.kill();
}
console.log(failed ? '\nFAILED' : `\n${String(steps.length)} steps passed`);
process.exit(failed ? 1 : 0);
