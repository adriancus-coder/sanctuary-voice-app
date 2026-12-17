/**
 * DEMO-CHURCH headless browser pass, in Romanian at phone (360 px) and desktop
 * width. Sanctuary Voice (in-memory database) on :8080 with a real OpenID
 * Connect test provider, and Vite on :5173 (as in development).
 *
 *   - a pastor whose church account names a church unknown here ("Demo Nord",
 *     demo with 60 min a day) signs in: the church is made, the team pages show
 *     "Demo până la …" and today's minutes, then the limit reached;
 *   - the listener page of a demo that has ended says so.
 *
 *   node scripts/browser-demo.ts [out-dir]     (needs Chromium; ports 8080, 5173 free)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';
import { startTestProvider } from '../src/server/auth/test-account-provider.ts';
import { osloDayOf } from '../src/lib/demo.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/demo';
const SV = 'http://localhost:5173';
const DAY = 24 * 60 * 60 * 1000;
mkdirSync(OUT, { recursive: true });

const provider = await startTestProvider({
  clientId: 'voice',
  clientSecret: 'browser-pass-secret',
  redirectUri: `${SV}/auth/callback`,
  postLogoutRedirectUri: `${SV}/team`,
  backchannelLogoutUri: `${SV}/auth/backchannel-logout`,
});
const t = await freshApp({ PUBLIC_BASE_URL: SV, ACCOUNT_ISSUER: provider.issuer, ACCOUNT_CLIENT_ID: 'voice', ACCOUNT_CLIENT_SECRET: 'browser-pass-secret', ROLES_FROM_ACCOUNT: 'true' });
await t.app.listen({ port: 8080, host: '127.0.0.1' });
assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' } })).statusCode, 201);
const until = osloDayOf(Date.now() + 20 * DAY);
provider.people.set('sub-pastor', {
  sub: 'sub-pastor',
  name: 'Pastor Nord',
  email: 'pastor@example.org',
  emailVerified: true,
  churches: ['demo-nord'],
  roles: { 'demo-nord': 'admin' },
  churchInfo: { 'demo-nord': { name: 'Demo Nord', demo_until: until, live_minutes_per_day: 60 } },
});
const ended = t.ctx.churches.create({ name: 'Demo Vest', slug: 'demo-vest' });
t.ctx.churchLanguages.set(ended.id, [{ code: 'en' }]);
t.ctx.churches.setDemo(ended.id, { demoUntil: osloDayOf(Date.now() - 3 * DAY), liveMinutesPerDay: null });

const vite = spawn('node_modules/.bin/vite', ['--port', '5173', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => { reject(new Error('vite did not start')); }, 60_000);
  vite.stdout.on('data', (d: Buffer) => {
    if (d.toString().includes('Local')) {
      clearTimeout(timer);
      resolve();
    }
  });
});

const problems: string[] = [];
const ok = (what: string): void => {
  console.log(`  ok  ${what}`);
};

async function page(browser: Browser, width: number): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'ro-RO', deviceScaleFactor: 2 });
  const p = await context.newPage();
  p.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return p;
}

const browser = await chromium.launch();
let failed = false;
try {
  for (const [name, width] of [['phone', 360], ['desktop', 1280]] as const) {
    console.log(`\n${name} (${String(width)} px)`);
    const p = await page(browser, width);
    provider.signInAs('sub-pastor');
    await p.goto(`${SV}/auth/login`);
    await p.waitForURL(`${SV}/team**`);
    const church = t.ctx.churches.getBySlug('demo-nord');
    assert.ok(church);
    assert.equal(t.ctx.accounts.getByEmail('pastor@example.org')?.role, 'owner');
    t.ctx.churchLanguages.set(church.id, [{ code: 'en' }]);
    t.ctx.db.prepare('INSERT OR REPLACE INTO live_usage (church_id, day, seconds) VALUES (?, ?, ?)').run(church.id, osloDayOf(), 25 * 60);
    await p.reload();
    await p.getByText(/^Demo până la /).first().waitFor();
    await p.getByText('Traducere live azi: 25 din 60 min').waitFor();
    await p.screenshot({ path: `${OUT}/${name}-1-echipa-demo-minute.png` });
    ok('a church unknown here is made at the first sign-in; the team page shows "Demo până la …" and today\'s minutes');

    t.ctx.db.prepare('INSERT OR REPLACE INTO live_usage (church_id, day, seconds) VALUES (?, ?, ?)').run(church.id, osloDayOf(), 60 * 60);
    await p.reload();
    await p.getByText('Limita zilnică de traducere a demo-ului a fost atinsă (60 min).').waitFor();
    await p.screenshot({ path: `${OUT}/${name}-2-echipa-limita-atinsa.png` });
    ok('the limit reached is shown');
    await p.context().close();

    const l = await page(browser, width);
    await l.goto(`${SV}/demo-vest`);
    await l.getByText('Demo-ul acestei biserici s-a încheiat.', { exact: false }).waitFor();
    assert.equal(await l.getByRole('button', { name: 'Încearcă din nou' }).count(), 0);
    await l.screenshot({ path: `${OUT}/${name}-3-ascultator-demo-incheiat.png` });
    ok('the listener page of an ended demo says so');
    await l.context().close();
  }
  assert.deepEqual(problems, [], 'no page errors');
  ok('no page errors');
} catch (err) {
  failed = true;
  console.error('FAILED', err);
} finally {
  await browser.close();
  vite.kill();
  await t.app.close();
  await provider.close();
}
process.exitCode = failed ? 1 : 0;
