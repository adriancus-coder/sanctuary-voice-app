/**
 * Copies the database to one file while the server keeps running.
 *
 *   npm run backup -- /var/data/backup-2026-12-13.db
 *
 * The copy is consistent (SQLite's online backup), so it can be downloaded,
 * kept, or put in place of DATABASE_PATH on another service while that service
 * is stopped. It holds everything the app stores: accounts, churches, settings
 * and up to 30 days of listener diagnostics. Treat it like the database itself.
 */
import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { loadConfig } from '../config.ts';

export async function backupDatabase(source: string, target: string): Promise<{ pages: number }> {
  if (existsSync(target)) throw new Error(`${target} already exists; choose another name.`);
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    const done = await db.backup(target);
    return { pages: done.totalPages };
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const target = process.argv[2];
  if (target === undefined) {
    console.error('Usage: npm run backup -- <file to write>');
    process.exitCode = 2;
    return;
  }
  try {
    const source = loadConfig().databasePath;
    const { pages } = await backupDatabase(source, target);
    console.log(`Copied ${source} to ${target} (${String(pages)} pages).`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
