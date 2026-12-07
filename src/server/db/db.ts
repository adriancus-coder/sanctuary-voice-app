/**
 * Opens the SQLite database, applies pragmas suited to a single long-lived web
 * service on a persistent disk, and runs outstanding migrations.
 *
 *  - WAL journal: readers never block the single writer, which matters while a
 *    service is live and the operator screen polls listener state.
 *  - foreign_keys ON: referential integrity is enforced (off by default in SQLite).
 *  - busy_timeout: brief waits instead of immediate SQLITE_BUSY under contention.
 *
 * `:memory:` is honoured for tests. The directory for a file database is created
 * if missing so a fresh Render disk needs no manual setup.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { migrate, type MigrationResult } from './migrations.ts';

export type DB = Database.Database;

export interface OpenOptions {
  /** Called with the migration result after the schema is current. */
  readonly onMigrated?: (result: MigrationResult) => void;
}

export function openDatabase(path: string, options: OpenOptions = {}): DB {
  if (path !== ':memory:' && !path.startsWith('file::memory:')) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  const result = migrate(db);
  options.onMigrated?.(result);
  return db;
}
