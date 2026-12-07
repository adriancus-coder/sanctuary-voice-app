/**
 * Schema migrations. Each migration has a monotonically increasing `version`
 * and an `up` that runs inside a transaction. The runner reads and writes
 * `PRAGMA user_version` so the same database can be opened repeatedly and only
 * the outstanding migrations run; applying the whole list to a fresh database
 * builds the current schema.
 *
 * Every row that belongs to a church carries `church_id` from the very first
 * migration — the app is multi-church from commit one.
 *
 * Later stages append migrations to the end of this list; they never edit a
 * migration that has shipped.
 */
import type { Database } from 'better-sqlite3';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: (db: Database) => void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'church',
    up: (db) => {
      db.exec(`
        CREATE TABLE church (
          id          TEXT PRIMARY KEY,
          slug        TEXT NOT NULL UNIQUE,
          name        TEXT NOT NULL,
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL
        ) STRICT;
      `);
    },
  },
];

/** Highest version defined. The database is "current" when user_version equals this. */
export function latestVersion(migrations: readonly Migration[] = MIGRATIONS): number {
  return migrations.reduce((max, m) => Math.max(max, m.version), 0);
}

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
  readonly applied: readonly string[];
}

/**
 * Applies every migration whose version is greater than the database's current
 * `user_version`, in order, each in its own transaction, then bumps the version.
 * Returns which migrations ran. Idempotent: a second call applies nothing.
 */
export function migrate(db: Database, migrations: readonly Migration[] = MIGRATIONS): MigrationResult {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  for (let i = 0; i < ordered.length; i++) {
    const expected = i + 1;
    const got = ordered[i]?.version;
    if (got !== expected) {
      throw new Error(`Migrations must be numbered 1..n with no gaps; expected ${String(expected)} but found ${String(got)}.`);
    }
  }
  const row = db.pragma('user_version', { simple: true }) as number;
  const from = typeof row === 'number' ? row : 0;
  const applied: string[] = [];
  for (const m of ordered) {
    if (m.version <= from) continue;
    const run = db.transaction(() => {
      m.up(db);
    });
    run();
    db.pragma(`user_version = ${String(m.version)}`);
    applied.push(`${String(m.version)}:${m.name}`);
  }
  return { from, to: latestVersion(ordered), applied };
}
