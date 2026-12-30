import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { buildApp } from '../app.ts';
import { freshContext } from '../test-support.ts';
import { migrate, MIGRATIONS } from '../db/migrations.ts';
import { churchIcon } from '../../lib/church-icon.ts';

const shell = readFileSync(new URL('../../../client/index.html', import.meta.url), 'utf8');

describe("CHURCH-ICON: a church's own home-screen icon", () => {
  it('has every file it names, and falls back to the usual mark', () => {
    for (const set of [null, 'bpms']) {
      for (const file of Object.values(churchIcon(set)) as string[]) assert.ok(existsSync(new URL(`../../../client/public${file}`, import.meta.url)), file);
    }
    assert.deepEqual(churchIcon('no-such-set'), churchIcon(null));
  });

  it('is given to the one church it was asked for', () => {
    const db = new Database(':memory:');
    migrate(db, MIGRATIONS.filter((m) => m.version < 26));
    const add = db.prepare("INSERT INTO church (id, slug, name, created_at, updated_at) VALUES (?, ?, ?, '', '')");
    add.run('a', 'maranata', 'Maranata-Oversettelse');
    add.run('b', 'maranata-oslo', 'Maranata Oslo');
    add.run('c', 'maranata-stavanger', 'Maranata Stavanger');
    migrate(db);
    assert.deepEqual(db.prepare('SELECT id, app_icon FROM church ORDER BY id').all(), [
      { id: 'a', app_icon: 'bpms' },
      { id: 'b', app_icon: null },
      { id: 'c', app_icon: 'bpms' },
    ]);
    db.close();
  });

  it('is what the page and the manifest name; other churches keep theirs', async () => {
    const ctx = freshContext();
    const own = ctx.churches.create({ name: 'Maranata', slug: 'maranata' });
    ctx.churches.create({ name: 'Betel', slug: 'betel' });
    ctx.db.prepare("UPDATE church SET app_icon = 'bpms' WHERE id = ?").run(own.id);
    const app = await buildApp(ctx, { shell });
    for (const [slug, set] of [['maranata', 'bpms'], ['betel', null]] as const) {
      const icon = churchIcon(set);
      const page = await app.inject({ method: 'GET', url: `/${slug}` });
      assert.ok(page.body.includes(`<link rel="apple-touch-icon" href="${icon.apple}" />`), slug);
      const manifest = (await app.inject({ method: 'GET', url: `/api/churches/${slug}/manifest.webmanifest` })).json<{ icons: { src: string }[] }>();
      assert.deepEqual(manifest.icons.map((i) => i.src), [icon.small, icon.large, icon.maskable]);
    }
    await app.close();
  });
});
