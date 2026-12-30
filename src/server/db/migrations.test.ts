import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { migrate, latestVersion, MIGRATIONS, type Migration } from './migrations.ts';

describe('migrate', () => {
  it('applies all migrations to a fresh database and sets user_version', () => {
    const db = new Database(':memory:');
    const result = migrate(db);
    assert.equal(result.from, 0);
    assert.equal(result.to, latestVersion());
    assert.equal(db.pragma('user_version', { simple: true }), latestVersion());
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    assert.ok(tables.includes('church'));
    db.close();
  });

  it('is idempotent — a second run applies nothing', () => {
    const db = new Database(':memory:');
    migrate(db);
    const second = migrate(db);
    assert.deepEqual(second.applied, []);
    db.close();
  });

  it('only applies outstanding migrations', () => {
    const db = new Database(':memory:');
    migrate(db, MIGRATIONS.slice(0, 1));
    const result = migrate(db);
    assert.ok(!result.applied.includes('1:church'));
    db.close();
  });

  it('rejects a gap in version numbers', () => {
    const broken: Migration[] = [
      { version: 1, name: 'a', up: () => undefined },
      { version: 3, name: 'c', up: () => undefined },
    ];
    const db = new Database(':memory:');
    assert.throws(() => migrate(db, broken), /no gaps/);
    db.close();
  });

  it('ships a contiguous 1..n migration list', () => {
    MIGRATIONS.forEach((m, i) => {
      assert.equal(m.version, i + 1);
    });
  });
});
