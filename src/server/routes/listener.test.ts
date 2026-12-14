import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { freshApp, type TestApp } from '../test-support.ts';
import type { ChurchLanguage } from '../churches/languages.ts';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { MockTransport } from '../live/transport.ts';

function makeJar() {
  const store = new Map<string, string>();
  return {
    capture(res: LightMyRequestResponse): void {
      for (const c of res.cookies as { name: string; value: string }[]) {
        if (c.value === '') store.delete(c.name);
        else store.set(c.name, c.value);
      }
    },
    header: () => [...store].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}
const inj = (app: FastifyInstance, jar: ReturnType<typeof makeJar>, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: jar.header() }, ...(payload !== undefined ? { payload } : {}) }).then((res) => {
    jar.capture(res);
    return res;
  });

const OWNER = { churchName: 'Betania', email: 'owner@betania.no', displayName: 'Noah', password: 'owner-password-1' };
async function owner(t: TestApp) {
  const jar = makeJar();
  await inj(t.app, jar, 'POST', '/api/auth/first-run', OWNER);
  return jar;
}
function slug(t: TestApp): string {
  const church = t.ctx.churches.list()[0];
  assert.ok(church);
  return church.slug;
}

describe('android app', () => {
  it('publishes the asset links and the download address only when they are configured', async () => {
    const bare = await freshApp();
    const none = await bare.app.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
    assert.deepEqual([none.statusCode, none.json()], [200, []]);
    const church = bare.ctx.churches.create({ name: 'Betania' });
    assert.equal((await bare.app.inject({ method: 'GET', url: `/api/churches/${church.slug}` })).json<{ androidApkUrl: string | null }>().androidApkUrl, null);
    await bare.app.close();

    const print = 'ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89';
    const t = await freshApp({ ANDROID_APP_FINGERPRINTS: `${print}, not-a-fingerprint`, ANDROID_APK_URL: 'https://downloads.example.org/sanctuary-voice.apk' });
    const res = await t.app.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
    assert.ok(String(res.headers['content-type']).startsWith('application/json'));
    const [statement] = res.json<{ relation: string[]; target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] } }[]>();
    assert.ok(statement);
    assert.ok(statement.relation.includes('delegate_permission/common.handle_all_urls'));
    assert.deepEqual(statement.target, { namespace: 'android_app', package_name: 'com.sanctuaryvoice.app', sha256_cert_fingerprints: [print.toUpperCase()] });
    const c2 = t.ctx.churches.create({ name: 'Betania' });
    assert.equal((await t.app.inject({ method: 'GET', url: `/api/churches/${c2.slug}` })).json<{ androidApkUrl: string }>().androidApkUrl, 'https://downloads.example.org/sanctuary-voice.apk');
    await t.app.close();
  });
});

describe('installable app', () => {
  it("gives each church its own manifest that starts at the church's address", async () => {
    const t = await freshApp();
    const church = t.ctx.churches.create({ name: 'Betania Oslo' });
    const res = await t.app.inject({ method: 'GET', url: `/api/churches/${church.slug}/manifest.webmanifest` });
    assert.equal(res.statusCode, 200);
    assert.ok(String(res.headers['content-type']).startsWith('application/manifest+json'));
    const manifest = res.json<{ name: string; start_url: string; display: string; icons: { sizes: string; purpose: string }[] }>();
    assert.deepEqual([manifest.start_url, manifest.display], [`/${church.slug}`, 'standalone']);
    assert.ok(manifest.name.startsWith('Betania Oslo'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/churches/nobody-here/manifest.webmanifest' })).statusCode, 404);
    await t.app.close();
  });
});

describe('church bootstrap + event languages', () => {
  it('owner sets languages; the public bootstrap returns them in their own language', async () => {
    const t = await freshApp();
    const jar = await owner(t);

    const put = await inj(t.app, jar, 'PUT', '/api/team/languages', {
      languages: [{ code: 'nb' }, { code: 'en' }, { code: 'ru' }],
    });
    assert.equal(put.statusCode, 200);
    assert.equal(put.json<{ languages: ChurchLanguage[] }>().languages.length, 3);

    const res = await t.app.inject({ method: 'GET', url: `/api/churches/${slug(t)}` });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ church: { name: string }; languages: { code: string; nativeName: string; listenLine: string; chooseLine: string; dir: string }[] }>();
    assert.equal(body.church.name, 'Betania');
    const nb = body.languages.find((l) => l.code === 'nb');
    assert.ok(nb);
    assert.equal(nb.nativeName, 'Norsk');
    assert.equal(nb.listenLine, 'Lytt til oversettelsen');
    assert.equal(nb.chooseLine, 'Velg språk');
    // The choose screen's prompt is built from the church's languages, each in itself.
    assert.deepEqual(
      body.languages.map((l) => l.chooseLine),
      ['Velg språk', 'Choose language', 'Выберите язык'],
    );
    assert.equal(nb.dir, 'ltr');
    await t.app.close();
  });

  it('only an owner can set languages', async () => {
    const t = await freshApp();
    const anon = makeJar();
    const res = await inj(t.app, anon, 'PUT', '/api/team/languages', { languages: [{ code: 'nb' }] });
    assert.equal(res.statusCode, 401);
    await t.app.close();
  });

  it('returns 404 for an unknown church', async () => {
    const t = await freshApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/churches/nope' });
    assert.equal(res.statusCode, 404);
    await t.app.close();
  });
});

describe('i18n bundles', () => {
  it('serves a language in that language', async () => {
    const t = await freshApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/i18n/ro' });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ lang: string; dir: string; strings: Record<string, string> }>();
    assert.equal(body.lang, 'ro');
    assert.equal(body.strings['action.haveProblem'], 'Am o problemă');
    await t.app.close();
  });

  it('falls back to English for an unknown language, never Romanian', async () => {
    const t = await freshApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/i18n/sw' });
    const body = res.json<{ strings: Record<string, string> }>();
    assert.equal(body.strings['action.haveProblem'], 'I have a problem');
    await t.app.close();
  });

  it('applies a church’s reviewed overrides', async () => {
    const t = await freshApp();
    await owner(t);
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    t.ctx.interfaceStrings.upsertMany(church.id, 'ro', [{ key: 'action.haveProblem', value: 'Ajutor', reviewed: true }]);

    const res = await t.app.inject({ method: 'GET', url: `/api/i18n/ro?church=${church.slug}` });
    assert.equal(res.json<{ strings: Record<string, string> }>().strings['action.haveProblem'], 'Ajutor');
    await t.app.close();
  });

  it('says "Choose language" in a generated language with the church’s own strings', async () => {
    const t = await freshApp();
    const jar = await owner(t);
    const church = t.ctx.churches.list()[0];
    assert.ok(church);
    assert.equal((await inj(t.app, jar, 'PUT', '/api/team/languages', { languages: [{ code: 'ro' }, { code: 'sw' }] })).statusCode, 200);
    t.ctx.interfaceStrings.upsertMany(church.id, 'sw', [
      { key: 'choose.prompt', value: 'Chagua lugha' },
      { key: 'choose.listenToTranslation', value: 'Sikiliza tafsiri' },
    ]);

    const res = await t.app.inject({ method: 'GET', url: `/api/churches/${church.slug}` });
    const sw = res.json<{ languages: { code: string; chooseLine: string; listenLine: string }[] }>().languages.find((l) => l.code === 'sw');
    assert.deepEqual([sw?.chooseLine, sw?.listenLine], ['Chagua lugha', 'Sikiliza tafsiri']);
    await t.app.close();
  });
});

describe('church settings', () => {
  it('owner sets a voice preset and listener limit', async () => {
    const t = await freshApp();
    const jar = await owner(t);
    const res = await inj(t.app, jar, 'PATCH', '/api/team/settings', { voiceName: 'Aoede', listenerLimit: 150 });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ settings: { voiceName: string; listenerLimit: number } }>();
    assert.equal(body.settings.voiceName, 'Aoede');
    assert.equal(body.settings.listenerLimit, 150);
    await t.app.close();
  });

  it('asks for headphones by default, tells the listener page, and the owner can turn it off', async () => {
    const t = await freshApp();
    const jar = await owner(t);
    const slug = t.ctx.churches.list()[0]?.slug ?? '';
    const info = async (): Promise<boolean | undefined> => (await t.app.inject({ method: 'GET', url: `/api/churches/${slug}` })).json<{ requireHeadphones?: boolean }>().requireHeadphones;

    const first = await inj(t.app, jar, 'GET', '/api/team/settings');
    assert.equal(first.json<{ settings: { requireHeadphones: boolean } }>().settings.requireHeadphones, true);
    assert.equal(await info(), true);

    const off = await inj(t.app, jar, 'PATCH', '/api/team/settings', { requireHeadphones: false });
    assert.equal(off.json<{ settings: { requireHeadphones: boolean } }>().settings.requireHeadphones, false);
    assert.equal(await info(), false);

    // Another setting leaves it as it was; a line-out key made later does too.
    await inj(t.app, jar, 'PATCH', '/api/team/settings', { listenerLimit: 40 });
    t.ctx.churchSettings.resetLineOutKey(t.ctx.churches.list()[0]?.id ?? '');
    assert.equal(await info(), false);

    const bad = await inj(t.app, jar, 'PATCH', '/api/team/settings', { requireHeadphones: 'yes' });
    assert.equal(bad.statusCode, 400);
    await t.app.close();
  });

  it('shows flags by default, tells the listener page, and only the owner can turn them off', async () => {
    const t = await freshApp();
    const jar = await owner(t);
    const church = t.ctx.churches.list()[0];
    const slug = church?.slug ?? '';
    const info = async (): Promise<boolean | undefined> => (await t.app.inject({ method: 'GET', url: `/api/churches/${slug}` })).json<{ showFlags?: boolean }>().showFlags;

    const first = await inj(t.app, jar, 'GET', '/api/team/settings');
    assert.equal(first.json<{ settings: { showFlags: boolean } }>().settings.showFlags, true);
    assert.equal(await info(), true);

    const off = await inj(t.app, jar, 'PATCH', '/api/team/settings', { showFlags: false });
    assert.equal(off.statusCode, 200);
    assert.equal(off.json<{ settings: { showFlags: boolean } }>().settings.showFlags, false);
    assert.equal(await info(), false);
    assert.equal(t.ctx.churchSettings.get(church?.id ?? '').showFlags, false);

    // Another setting leaves it as it was, and it leaves the other settings alone.
    const other = await inj(t.app, jar, 'PATCH', '/api/team/settings', { requireHeadphones: false });
    assert.equal(other.json<{ settings: { showFlags: boolean; requireHeadphones: boolean } }>().settings.showFlags, false);
    assert.equal(await info(), false);

    const on = await inj(t.app, jar, 'PATCH', '/api/team/settings', { showFlags: true });
    assert.equal(on.json<{ settings: { showFlags: boolean; requireHeadphones: boolean } }>().settings.showFlags, true);
    assert.equal(on.json<{ settings: { showFlags: boolean; requireHeadphones: boolean } }>().settings.requireHeadphones, false);
    assert.equal(await info(), true);

    const bad = await inj(t.app, jar, 'PATCH', '/api/team/settings', { showFlags: 'yes' });
    assert.equal(bad.statusCode, 400);
    // Not signed in: the setting cannot be changed.
    const anonymous = await t.app.inject({ method: 'PATCH', url: '/api/team/settings', payload: { showFlags: false } });
    assert.ok(anonymous.statusCode === 401 || anonymous.statusCode === 403, `status ${String(anonymous.statusCode)}`);
    assert.equal(await info(), true);
    await t.app.close();
  });

  it('keeps the speaker languages the owner sets, and a running service follows them (H10)', async () => {
    const transport = new MockTransport();
    const engine = new MockEngine({ clock: new FakeClock(), speechThreshold: 2 });
    const t = await freshApp({}, { engineFactory: () => engine, transportFactory: () => transport, pumpScheduler: { start: () => () => undefined } });
    const jar = await owner(t);
    const churchId = t.ctx.churches.list()[0]?.id ?? '';
    interface Body {
      settings: { speakerLanguages: string[]; speakerLanguagesInUse: string[] };
    }

    const first = (await inj(t.app, jar, 'GET', '/api/team/settings')).json<Body>();
    assert.deepEqual(first.settings.speakerLanguages, []);
    assert.deepEqual(first.settings.speakerLanguagesInUse, ['ro', 'nb'], 'the default until the church sets its own');

    t.ctx.churchLanguages.set(churchId, [{ code: 'ro' }, { code: 'en' }]);
    await t.ctx.live.start(churchId);
    assert.equal(t.ctx.live.snapshot(churchId).source, 'ro');

    const set = await inj(t.app, jar, 'PATCH', '/api/team/settings', { speakerLanguages: ['EN', 'ro', 'en'] });
    assert.equal(set.statusCode, 200);
    assert.deepEqual(set.json<Body>().settings.speakerLanguages, ['en', 'ro'], 'lower-cased, duplicates dropped');
    assert.deepEqual(set.json<Body>().settings.speakerLanguagesInUse, ['en', 'ro']);
    assert.equal(t.ctx.live.snapshot(churchId).source, 'en', 'the running service follows at once');

    // Another setting leaves them; an empty list goes back to the default.
    await inj(t.app, jar, 'PATCH', '/api/team/settings', { listenerLimit: 40 });
    assert.deepEqual(t.ctx.churchSettings.get(churchId).speakerLanguages, ['en', 'ro']);
    const reset = await inj(t.app, jar, 'PATCH', '/api/team/settings', { speakerLanguages: [] });
    assert.deepEqual(reset.json<Body>().settings.speakerLanguagesInUse, ['ro', 'nb']);

    assert.equal((await inj(t.app, jar, 'PATCH', '/api/team/settings', { speakerLanguages: ['ro', 'nb', 'en', 'ru', 'uk'] })).statusCode, 400);
    assert.equal((await inj(t.app, jar, 'PATCH', '/api/team/settings', { speakerLanguages: ['romanian!'] })).statusCode, 400);
    await t.ctx.live.stopAll();
    await t.app.close();
  });
});
