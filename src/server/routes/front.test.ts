import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApp } from '../app.ts';
import { freshApp, freshContext } from '../test-support.ts';
import { FRONT_CATALOG } from '../../i18n/front-catalog.ts';

const template = readFileSync(new URL('../../../client/front.html', import.meta.url), 'utf8');

async function appWithFrontPage(overrides: Record<string, string> = {}) {
  const ctx = freshContext(overrides);
  const app = await buildApp(ctx, { frontTemplate: template, shell: '<!doctype html><div id="app"></div>' });
  await app.ready();
  return { app, ctx };
}

describe('the front page at /', () => {
  it("answers in the browser's language", async () => {
    const { app } = await appWithFrontPage();
    const res = await app.inject({ method: 'GET', url: '/', headers: { 'accept-language': 'nb-NO,nb;q=0.9,en;q=0.8' } });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] ?? '', /^text\/html; charset=utf-8/);
    assert.equal(res.headers['content-language'], 'nb');
    assert.equal(res.headers.vary, 'Accept-Language, X-Requested-With');
    assert.equal(res.headers['cache-control'], 'no-cache');
    assert.match(res.body, /<html lang="nb">/);
    assert.ok(res.body.includes(FRONT_CATALOG.nb['hero.title']));
    await app.close();
  });

  it('answers in the language asked for in the address, whatever the browser says', async () => {
    const { app } = await appWithFrontPage();
    const res = await app.inject({ method: 'GET', url: '/?lang=ru', headers: { 'accept-language': 'ro' } });
    assert.match(res.body, /<html lang="ru">/);
    const fallback = await app.inject({ method: 'GET', url: '/?lang=xx' });
    assert.match(fallback.body, /<html lang="en">/);
    await app.close();
  });

  it('uses the public address and the contact address of the installation', async () => {
    const { app } = await appWithFrontPage({ PUBLIC_BASE_URL: 'https://sanctuaryvoice.com/', CONTACT_EMAIL: 'hello@example.org' });
    const res = await app.inject({ method: 'GET', url: '/?lang=en' });
    assert.match(res.body, /<meta property="og:url" content="https:\/\/sanctuaryvoice\.com\/\?lang=en"/);
    assert.match(res.body, /href="mailto:hello@example\.org"/);
    assert.match(res.body, /sanctuaryvoice\.com\/your-church/);
    await app.close();
  });

  it('takes the join form without its script to the church, when there is one at that address', async () => {
    const { app, ctx } = await appWithFrontPage();
    ctx.churches.create({ name: 'Betel Oslo', slug: 'betel' });
    const found = await app.inject({ method: 'GET', url: '/?church=sanctuaryvoice.com%2FBetel' });
    assert.equal(found.statusCode, 303);
    assert.equal(found.headers.location, '/betel');
    const missing = await app.inject({ method: 'GET', url: '/?church=nowhere' });
    assert.equal(missing.statusCode, 200);
    assert.match(missing.body, /<html lang="en">/);
    await app.close();
  });

  it("gives the Android app the app's shell, not the front page", async () => {
    const { app, ctx } = await appWithFrontPage();
    const res = await app.inject({ method: 'GET', url: '/', headers: { 'x-requested-with': ctx.config.android.appId, 'accept-language': 'ro' } });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<div id="app"><\/div>/);
    assert.doesNotMatch(res.body, /class="hero"/);
    const other = await app.inject({ method: 'GET', url: '/', headers: { 'x-requested-with': 'com.example.browser' } });
    assert.match(other.body, /class="hero"/);
    await app.close();
  });

  it('does not offer the template under its own file name', async () => {
    const { app } = await appWithFrontPage();
    const res = await app.inject({ method: 'GET', url: '/front.html' });
    assert.equal(res.statusCode, 301);
    assert.equal(res.headers.location, '/');
    await app.close();
  });

  it('is not there when the client is not built', async () => {
    const { app } = await freshApp();
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 404);
    await app.close();
  });
});
