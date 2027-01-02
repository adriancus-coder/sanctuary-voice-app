/**
 * ROLES-SIMPLE headless browser pass: the team pages with ROLES_FROM_ACCOUNT on,
 * at phone (360 px) and desktop width, in Romanian.
 *
 * Runs Sanctuary Voice (in-memory database) on :8080 with a real OpenID Connect
 * test provider configured like cont.sanctuaryvoice.com, and Vite on :5173 (as
 * in development). Three people sign in with the church account:
 *   - Gina, no translation tick → Member here (looks);
 *   - Mihai, the translation tick → Operator here;
 *   - Adrian (the first owner), Operator there, but the only owner → stays Owner,
 *     and the owners are told.
 * Then checks the Members page: roles shown with "Schimbă în contul bisericii",
 * no role buttons for church-account people, the warning on Members and Live.
 *
 *   node scripts/browser-roles.ts [out-dir]     (needs Chromium; ports 8080, 5173 free)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { freshApp } from '../src/server/test-support.ts';
import { startTestProvider } from '../src/server/auth/test-account-provider.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2] ?? 'test-results/roles';
const SV = 'http://localhost:5173';
const OWNER = { churchName: 'Maranata Stavanger', email: 'owner@maranata.no', displayName: 'Adrian', password: 'owner-password-1' };
mkdirSync(OUT, { recursive: true });

const provider = await startTestProvider({
  clientId: 'voice',
  clientSecret: 'browser-pass-secret',
  redirectUri: `${SV}/auth/callback`,
  postLogoutRedirectUri: `${SV}/team`,
  backchannelLogoutUri: `${SV}/auth/backchannel-logout`,
});
const t = await freshApp({
  PUBLIC_BASE_URL: SV,
  ACCOUNT_ISSUER: provider.issuer,
  ACCOUNT_CLIENT_ID: 'voice',
  ACCOUNT_CLIENT_SECRET: 'browser-pass-secret',
  ROLES_FROM_ACCOUNT: 'true',
});
await t.app.listen({ port: 8080, host: '127.0.0.1' });
assert.equal((await t.app.inject({ method: 'POST', url: '/api/auth/first-run', payload: OWNER })).statusCode, 201);
const church = t.ctx.churches.list()[0];
assert.ok(church);
t.ctx.churchLanguages.set(church.id, [{ code: 'en' }, { code: 'no' }]);
// Someone who signs in the old way: their role stays local and editable.
t.ctx.accounts.create({ churchId: church.id, email: 'local@maranata.no', displayName: 'Lia (local)', role: 'operator' });
for (const [sub, name, email, duties] of [
  ['sub-gina', 'Gina Cântă', 'gina@example.org', ['songs', 'live']],
  ['sub-mihai', 'Mihai Membru', 'mihai@example.org', ['live', 'translation']],
  ['sub-owner', 'Adrian', OWNER.email, ['translation']],
] as const) {
  provider.people.set(sub, { sub, name, email, emailVerified: true, churches: [church.slug], churchRoles: { [church.slug]: { role: 'operator', duties: [...duties] } } });
}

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

const steps: string[] = [];
const ok = (what: string): void => {
  steps.push(what);
  console.log(`  ok  ${what}`);
};
const problems: string[] = [];

async function signInAs(browser: Browser, sub: string, width: number): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'ro-RO', deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  provider.signInAs(sub);
  await page.goto(`${SV}/auth/login`);
  await page.waitForURL(`${SV}/team**`);
  return page;
}

const browser = await chromium.launch();
let failed = false;
try {
  for (const [name, width] of [['phone', 360], ['desktop', 1280]] as const) {
    console.log(`\n${name} (${String(width)} px)`);
    for (const sub of ['sub-gina', 'sub-mihai']) await (await signInAs(browser, sub, width)).context().close();
    assert.equal(t.ctx.accounts.getByEmail('gina@example.org')?.role, 'guest');
    assert.equal(t.ctx.accounts.getByEmail('mihai@example.org')?.role, 'operator');
    ok('church-account sign-in: the translation tick → Operator, without it → Membru');

    const page = await signInAs(browser, 'sub-owner', width);
    assert.equal(t.ctx.accounts.getByEmail(OWNER.email)?.role, 'owner');
    await page.getByText('Biserica ar rămâne fără Owner').first().waitFor();
    await page.screenshot({ path: `${OUT}/${name}-1-live-ultimul-proprietar.png`, fullPage: false });
    ok('the last owner stays Owner; warning on the live page');

    await page.goto(`${SV}/team/members`);
    await page.getByText('Mihai Membru').first().waitFor();
    await page.getByText('Biserica ar rămâne fără Owner').waitFor();
    const links = page.getByRole('link', { name: 'Schimbă în contul bisericii' });
    assert.ok((await links.count()) >= 3, 'the link next to each church-account member and in the warning');
    assert.equal(await links.first().getAttribute('href'), provider.issuer);
    assert.equal(await links.first().getAttribute('target'), '_blank');
    assert.equal(await page.getByRole('button', { name: 'Fă-l operator' }).count(), 0, 'no one-click role for a church-account guest');
    await page.getByText('Membru (setat în contul bisericii)', { exact: false }).waitFor();
    await page.getByText('Operator (setat în contul bisericii)', { exact: false }).waitFor();
    await page.screenshot({ path: `${OUT}/${name}-2-membri.png`, fullPage: true });
    ok('Members: roles shown with "setat în contul bisericii" and the link; no one-click role');

    const mihai = page.locator('li[id^="member-"]', { hasText: 'Mihai Membru' });
    await mihai.getByRole('button', { name: 'Administrează' }).click();
    assert.equal(await mihai.getByRole('button', { name: 'Fă-l Owner' }).count(), 0, 'no role buttons for a church-account member');
    await mihai.getByRole('button', { name: 'Oprește accesul' }).waitFor();
    await mihai.getByRole('button', { name: 'Închide', exact: true }).click();
    const lia = page.locator('li[id^="member-"]', { hasText: 'Lia (local)' });
    await lia.getByRole('button', { name: 'Administrează' }).click();
    await lia.getByRole('button', { name: 'Fă-l Owner' }).waitFor();
    await page.screenshot({ path: `${OUT}/${name}-3-membru-local-editabil.png`, fullPage: false });
    ok('a member who signs in the old way keeps a local role the owner edits here');
    await page.context().close();
  }
  assert.deepEqual(problems, [], 'no page errors');
  ok('no page errors');
} catch (err) {
  failed = true;
  console.error('FAILED after', steps.at(-1) ?? 'start', err);
} finally {
  await browser.close();
  vite.kill();
  await t.app.close();
  await provider.close();
}
console.log(failed ? '\nBrowser pass FAILED' : `\nBrowser pass: all ${String(steps.length)} steps passed. Screenshots in ${OUT}/`);
process.exit(failed ? 1 : 0);
