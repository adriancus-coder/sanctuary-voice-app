/**
 * Which team member a person from the account service is, and whether they
 * may come in. This is the app's own decision (INTEGRATION.md, sections 4–5,
 * with this app's rule that nobody is created here: the church admin adds
 * team members, and the account service only confirms who they are):
 *
 *   1. the app was not given to them (no `apps` entry for this client) → no_app;
 *   2. the team member already linked to this `sub`; or else
 *   3. the team member with this email, when the email is verified and that
 *      member is not linked yet: linked now, once (their role stays);
 *      nobody → unknown (ask the church admin);
 *   4. a disabled team member → disabled;
 *   5. the member's church (its slug is the church key) is not among the
 *      churches the token lists → no_church.
 *
 * On success the name and email follow the account service.
 */
import type { AppContext } from '../context.ts';
import type { Account } from './accounts.ts';
import type { AccountIdentity } from './account-sso.ts';

export type Refusal = 'no_app' | 'unknown' | 'disabled' | 'no_church';

export type MemberOutcome = { readonly ok: true; readonly account: Account } | { readonly ok: false; readonly reason: Refusal };

export function memberFor(ctx: AppContext, identity: AccountIdentity): MemberOutcome {
  if (identity.churches === null) return { ok: false, reason: 'no_app' };
  let account = ctx.accounts.getByAccountSub(identity.sub);
  if (!account && identity.email !== null && identity.emailVerified) {
    const byEmail = ctx.accounts.getByEmail(identity.email);
    if (byEmail?.accountSub === null) account = ctx.accounts.linkAccountSub(byEmail.id, identity.sub);
  }
  if (!account) return { ok: false, reason: 'unknown' };
  if (account.disabledAt !== null) return { ok: false, reason: 'disabled' };
  if (!mayUseChurch(ctx, account, identity.churches)) return { ok: false, reason: 'no_church' };
  const updated = ctx.accounts.updateFromAccount(account.id, {
    ...(identity.name !== null ? { displayName: identity.name } : {}),
    ...(identity.email !== null && identity.emailVerified ? { email: identity.email } : {}),
  });
  return { ok: true, account: updated };
}

/** Whether the token's church keys include the team member's church (by its slug). */
export function mayUseChurch(ctx: AppContext, account: Account, churches: readonly string[]): boolean {
  const slug = ctx.churches.getById(account.churchId)?.slug;
  return slug !== undefined && churches.includes(slug);
}
