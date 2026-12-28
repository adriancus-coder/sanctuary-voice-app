import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApp } from '../app.ts';
import { freshContext } from '../test-support.ts';

const shell = readFileSync(new URL('../../../client/index.html', import.meta.url), 'utf8');

describe("PWA-INSTALL: a church's address", () => {
  it("names the church's own manifest and name from the first byte", async () => {
    const ctx = freshContext();
    const church = ctx.churches.create({ name: 'Betel "Oslo" & $& venner', slug: 'betel' });
    const app = await buildApp(ctx, { shell });
    for (const url of [`/${church.slug}`, `/${church.slug}/`, `/${church.slug}?x=1`]) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.match(res.headers['content-type'] ?? '', /^text\/html/);
      assert.equal(res.headers['cache-control'], 'no-cache');
      assert.ok(res.body.includes('<link rel="manifest" href="/api/churches/betel/manifest.webmanifest" />'), url);
      assert.ok(!res.body.includes('href="/manifest.webmanifest"'));
      assert.ok(res.body.includes('<meta name="apple-mobile-web-app-title" content="Betel &quot;Oslo&quot; &amp; $&amp; venner" />'), res.body);
    }
    await app.close();
  });

  it('leaves every other address as it was', async () => {
    const ctx = freshContext();
    ctx.churches.create({ name: 'Betel', slug: 'betel' });
    const app = await buildApp(ctx, { shell });
    for (const url of ['/nobody-here', '/betel/line-out', '/%E0%A4%A', '/api/nothing']) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(!res.body.includes('/api/churches/betel/'), url);
    }
    await app.close();
  });
});
