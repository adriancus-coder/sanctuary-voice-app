/**
 * Adds another church to a running installation.
 *
 * The first church is made on the first-run screen. Every later one is made
 * here, by whoever runs the server (on Render: the service's Shell):
 *
 *   npm run add-church -- --name "Biserica Betel" --email owner@example.org [--slug betel]
 *
 * It creates the church and an owner invitation for that email, and prints the
 * invitation link (valid 7 days). The person opens it, names themselves and
 * adds a passkey or a password; nothing else about them is entered here. No
 * email is sent: pass the link on yourself.
 *
 * It opens the same SQLite file as the server (DATABASE_PATH), which is safe
 * while the server runs.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { openDatabase, type DB } from '../db/db.ts';
import { ChurchStore, type Church } from '../churches/churches.ts';
import { AccountStore } from '../auth/accounts.ts';
import { InvitationStore } from '../auth/invitations.ts';
import { isEmail, normaliseEmail } from '../auth/tokens.ts';
import { AppError, badRequest, conflict } from '../errors.ts';

export interface AddedChurch {
  readonly church: Church;
  readonly inviteUrl: string;
  readonly expiresAt: string;
}

/** `teamUrl` is where the team app starts (config.teamUrl): the invitation page is under it. */
export function addChurch(db: DB, teamUrl: string, input: { name: string; email: string; slug?: string }): AddedChurch {
  if (!isEmail(input.email)) throw badRequest('Enter a valid email address.');
  const email = normaliseEmail(input.email);
  if (new AccountStore(db).getByEmail(email)) throw conflict('That email already has an account.', 'email_taken');
  // One account per email: a second open invitation could never be accepted,
  // and its church would be left without an owner.
  const open = db.prepare('SELECT 1 FROM invitation WHERE email_lower = ? AND accepted_at IS NULL AND expires_at > ?').get(email, new Date().toISOString());
  if (open !== undefined) throw conflict('That email already has an invitation waiting.', 'invitation_pending');
  // Church and invitation together, or neither.
  return db.transaction((): AddedChurch => {
    const church = new ChurchStore(db).create({ name: input.name, ...(input.slug ? { slug: input.slug } : {}) });
    const { token, invitation } = new InvitationStore(db).create({ churchId: church.id, email: input.email, role: 'owner', invitedBy: null });
    return { church, inviteUrl: `${teamUrl}/invite?token=${encodeURIComponent(token)}`, expiresAt: invitation.expiresAt };
  })();
}

function main(): void {
  const { values } = parseArgs({ options: { name: { type: 'string' }, email: { type: 'string' }, slug: { type: 'string' } } });
  if (values.name === undefined || values.email === undefined) {
    console.error('Usage: npm run add-church -- --name "<church name>" --email <owner email> [--slug <address>]');
    process.exitCode = 2;
    return;
  }
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  try {
    const added = addChurch(db, config.teamUrl, { name: values.name, email: values.email, ...(values.slug ? { slug: values.slug } : {}) });
    console.log(`Church created: ${added.church.name}`);
    console.log(`Listener address: ${config.publicBaseUrl}/${added.church.slug}`);
    console.log(`Owner invitation for ${values.email} (valid until ${added.expiresAt}):`);
    console.log(added.inviteUrl);
  } catch (err) {
    console.error(err instanceof AppError ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

if (import.meta.main) main();
