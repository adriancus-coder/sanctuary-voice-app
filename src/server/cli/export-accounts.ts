/**
 * Writes the team of every church in the account service's import format, so
 * the owner can bring the existing team into https://cont.sanctuaryvoice.com
 * (Administration → Import) before switching the sign-in over:
 *
 *   npm run export-accounts                          # to the screen
 *   npm run export-accounts -- --out team.json       # to a file
 *   npm run export-accounts -- --church maranata-stavanger --app voice
 *
 * One entry per active team member:
 *   { "email", "name", "app", "church", "churchName", "role" }
 * `app` is this app's client id at the account service (ACCOUNT_CLIENT_ID, or
 * `voice` when it is not set), `church` is the church key (the church's slug),
 * `role` the member's role here (owner, operator), which the account service
 * keeps for reference only: the roles stay in this app. Disabled members are
 * left out. Nothing is changed in the database.
 *
 * It opens the same SQLite file as the server (DATABASE_PATH), which is safe
 * while the server runs (on Render: the service's Shell).
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { openDatabase, type DB } from '../db/db.ts';
import { ChurchStore } from '../churches/churches.ts';
import { AccountStore } from '../auth/accounts.ts';

/** The app id used when ACCOUNT_CLIENT_ID is not set: the one docs/DEPLOY.md tells the owner to register. */
export const DEFAULT_APP_ID = 'voice';

export interface ImportEntry {
  readonly email: string;
  readonly name: string;
  readonly app: string;
  readonly church: string;
  readonly churchName: string;
  readonly role: string;
}

export function exportAccounts(db: DB, input: { app: string; church?: string }): ImportEntry[] {
  const accounts = new AccountStore(db);
  const entries: ImportEntry[] = [];
  for (const church of new ChurchStore(db).list()) {
    if (input.church !== undefined && church.slug !== input.church) continue;
    for (const member of accounts.listByChurch(church.id)) {
      if (member.disabledAt !== null) continue;
      entries.push({ email: member.email.toLowerCase(), name: member.displayName, app: input.app, church: church.slug, churchName: church.name, role: member.role });
    }
  }
  return entries;
}

function main(): void {
  const { values } = parseArgs({ options: { out: { type: 'string' }, app: { type: 'string' }, church: { type: 'string' } } });
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  try {
    const app = values.app ?? config.account?.clientId ?? DEFAULT_APP_ID;
    const entries = exportAccounts(db, { app, ...(values.church !== undefined ? { church: values.church } : {}) });
    const json = `${JSON.stringify(entries, null, 2)}\n`;
    if (values.out !== undefined) {
      writeFileSync(values.out, json, { mode: 0o600 });
      console.error(`${String(entries.length)} team members written to ${values.out} (app "${app}").`);
    } else {
      process.stdout.write(json);
    }
  } finally {
    db.close();
  }
}

if (import.meta.main) main();
