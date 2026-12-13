/**
 * The listener interface in a language the app does not ship: translated once
 * per church by the text model, served while pending as English, and never for
 * a language the church does not offer.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';
import { MockTextTranslator, type StringsRequest } from '../ai/text.ts';
import { RETRY_AFTER_FAILURE_MS } from './generate.ts';
import { CATALOGS } from '../../i18n/catalog.ts';

const OWNER = {
  churchName: 'Betania',
  email: 'owner@betania.no',
  displayName: 'Noah',
  password: 'owner-password-1',
};

async function setup(translator: MockTextTranslator | null): Promise<{ t: TestApp; churchId: string; slug: string; cookie: string }> {
  const t = await freshApp({}, { translator, voice: null });
  const first = await t.app.inject({
    method: 'POST',
    url: '/api/auth/first-run',
    payload: OWNER,
  });
  const cookie = (first.cookies as { name: string; value: string }[]).map((c) => `${c.name}=${c.value}`).join('; ');
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  t.ctx.churchLanguages.set(church.id, [{ code: 'ro' }, { code: 'sw' }]);
  return { t, churchId: church.id, slug: church.slug, cookie };
}

async function bundle(
  app: FastifyInstance,
  lang: string,
  slug: string,
): Promise<{
  lang: string;
  dir: string;
  pending: boolean;
  strings: Record<string, string>;
}> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/i18n/${lang}?church=${slug}`,
  });
  assert.equal(res.statusCode, 200);
  return res.json();
}

const english = CATALOGS['en'] ?? {};

describe('listener interface for a language the app does not ship', () => {
  it('is English and pending at first, then the translated strings, generated once', async () => {
    const translator = new MockTextTranslator();
    const { t, churchId, slug } = await setup(translator);
    const first = await bundle(t.app, 'sw', slug);
    assert.equal(first.pending, true);
    assert.equal(first.strings['listen.heading.on'], english['listen.heading.on']);
    await t.ctx.interfaceGenerator.ensure(churchId, 'sw');
    const ready = await bundle(t.app, 'sw', slug);
    assert.equal(ready.pending, false);
    assert.equal(ready.strings['listen.heading.on'], `[sw] ${english['listen.heading.on'] ?? ''}`);
    assert.equal(ready.strings['listen.speakingNow'], `[sw] ${english['listen.speakingNow'] ?? ''}`);
    await bundle(t.app, 'sw', slug);
    assert.equal(translator.stringCalls.length, 1);
    assert.equal(translator.stringCalls[0]?.target, 'sw');
    await t.app.close();
  });

  it('never asks the model for a built-in language or one the church does not offer', async () => {
    const translator = new MockTextTranslator();
    const { t, slug } = await setup(translator);
    const ro = await bundle(t.app, 'ro', slug);
    assert.equal(ro.pending, false);
    assert.equal(ro.strings['live'], 'În direct');
    const es = await bundle(t.app, 'es', slug); // built in, though not offered
    assert.equal(es.strings['live'], 'En directo');
    const am = await bundle(t.app, 'am', slug); // not built in, not offered
    assert.equal(am.pending, false);
    assert.equal(am.strings['live'], 'Live');
    assert.equal(translator.stringCalls.length, 0);
    await t.app.close();
  });

  it('starts when the team adds the language', async () => {
    const translator = new MockTextTranslator();
    const { t, churchId, cookie } = await setup(translator);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/team/languages',
      headers: { cookie },
      payload: { code: 'ti' },
    });
    assert.equal(res.statusCode, 200);
    await t.ctx.interfaceGenerator.ensure(churchId, 'ti'); // joins the run the route started
    // Every offered language still missing its strings is started, the new one included.
    assert.deepEqual(translator.stringCalls.map((c) => c.target).sort(), ['sw', 'ti']);
    assert.equal(t.ctx.interfaceGenerator.status(churchId, 'ti'), 'ready');
    await t.app.close();
  });

  it('keeps English for a string that lost its placeholder, and owner edits stay', async () => {
    const translator = new MockTextTranslator();
    translator.translateStrings = (request: StringsRequest) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(request.strings)) out[k] = `~${v}`;
      out['listen.speakingNow'] = 'no placeholder here';
      return Promise.resolve(out);
    };
    const { t, churchId, slug } = await setup(translator);
    t.ctx.interfaceStrings.upsertMany(churchId, 'sw', [{ key: 'live', value: 'Mubashara', reviewed: true }]);
    // An owner edit alone already makes the language "ready"; drop it to regenerate.
    t.ctx.db.prepare("DELETE FROM interface_string WHERE lang = 'sw'").run();
    await t.ctx.interfaceGenerator.ensure(churchId, 'sw');
    t.ctx.interfaceStrings.upsertMany(churchId, 'sw', [{ key: 'live', value: 'Mubashara', reviewed: true }]);
    const b = await bundle(t.app, 'sw', slug);
    assert.equal(b.strings['listen.speakingNow'], english['listen.speakingNow']);
    assert.equal(b.strings['listen.showText'], `~${english['listen.showText'] ?? ''}`);
    assert.equal(b.strings['live'], 'Mubashara');
    await t.app.close();
  });

  it('after a failure stays English and tries again only after a pause', async () => {
    const translator = new MockTextTranslator();
    translator.fail = true;
    const { t, churchId, slug } = await setup(translator);
    await t.ctx.interfaceGenerator.ensure(churchId, 'sw');
    assert.equal(translator.stringCalls.length, 1);
    const b = await bundle(t.app, 'sw', slug);
    assert.equal(b.pending, true);
    assert.equal(b.strings['live'], 'Live');
    await t.ctx.interfaceGenerator.ensure(churchId, 'sw');
    assert.equal(translator.stringCalls.length, 1, `no new try within ${String(RETRY_AFTER_FAILURE_MS)} ms`);
    await t.app.close();
  });

  it('without a translator the language is simply English, not pending', async () => {
    const { t, slug } = await setup(null);
    const b = await bundle(t.app, 'sw', slug);
    assert.equal(b.pending, false);
    assert.equal(b.strings['live'], 'Live');
    await t.app.close();
  });

  it('lays out right-to-left languages from the right', async () => {
    const { t, slug } = await setup(null);
    assert.equal((await bundle(t.app, 'ar', slug)).dir, 'rtl');
    assert.equal((await bundle(t.app, 'fa', slug)).dir, 'rtl');
    assert.equal((await bundle(t.app, 'es', slug)).dir, 'ltr');
    await t.app.close();
  });
});
