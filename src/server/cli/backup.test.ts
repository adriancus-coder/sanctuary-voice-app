import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/db.ts';
import { ChurchStore } from '../churches/churches.ts';
import { backupDatabase } from './backup.ts';

describe('backup', () => {
  it('copies the database, open and in use, to a file that opens as the same database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sv-backup-'));
    try {
      const source = join(dir, 'sanctuary.db');
      const target = join(dir, 'copy.db');
      const live = openDatabase(source);
      new ChurchStore(live).create({ name: 'Biserica Betel', slug: 'betel' });

      const { pages } = await backupDatabase(source, target);
      assert.ok(pages > 0);
      // Written after the copy: must not be in it.
      new ChurchStore(live).create({ name: 'Biserica Elim', slug: 'elim' });
      live.close();

      const copy = openDatabase(target);
      assert.equal(new ChurchStore(copy).getBySlug('betel')?.name, 'Biserica Betel');
      assert.equal(new ChurchStore(copy).getBySlug('elim'), undefined);
      copy.close();

      await assert.rejects(backupDatabase(source, target), /already exists/);
      await assert.rejects(backupDatabase(join(dir, 'missing.db'), join(dir, 'x.db')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
