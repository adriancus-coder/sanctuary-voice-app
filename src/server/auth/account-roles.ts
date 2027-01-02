/**
 * ROLES-SIMPLE: the team role follows the one role set at the account service.
 *
 * The owner sets each person's role in one place, cont.sanctuaryvoice.com:
 * Owner, Leader, Operator or Member, with ticks (TEAM-ROLES, claim
 * `church_roles`). account-sso.ts reduces it to what matters here:
 *
 *   no `translation` tick → guest  → guest     (looks; shown as Member)
 *   the tick `translation` → member → operator  (runs services)
 *   Owner                 → admin  → owner     (team, settings, everything)
 *
 * Where no such role is set yet, the older role of this app's access counts
 * (claim `app_roles`: guest, member, admin).
 *
 * Applied at every church-account sign-in and every background refresh, only
 * while ROLES_FROM_ACCOUNT is on, and only to the person who signed in with the
 * church account (people who sign in the old way keep their local role). The
 * role is read from the database at every request, so a change takes effect
 * without signing anyone out. Two things are never done:
 *
 *   - a live service is never put at risk: while the church's service is
 *     running, a role is never lowered (it waits for the next sign-in or
 *     refresh after the service has stopped); a higher role applies at once;
 *   - a church is never left without an owner: when the account would take
 *     the owner role from the church's last active owner, they keep it, a
 *     warning is logged and the owners see a notice on the team pages until
 *     someone else is Owner at the account service.
 */
import type { AppContext } from '../context.ts';
import type { Account, Role } from './accounts.ts';
import type { AccountIdentity, AccountRole } from './account-sso.ts';

/** How each account-service role is called in this app. */
export const ROLE_FROM_ACCOUNT: Readonly<Record<AccountRole, Role>> = { guest: 'guest', member: 'operator', admin: 'owner' };

const RANK: Readonly<Record<Role, number>> = { guest: 0, operator: 1, owner: 2 };

export type RoleOutcome =
  /** ROLES_FROM_ACCOUNT is off: nothing changes. */
  | 'off'
  /** The token carries no role for this church: the role here stays. */
  | 'no_role'
  /** Already the role the account asks for. */
  | 'unchanged'
  | 'changed'
  /** A lower role waits until the church's live service has stopped. */
  | 'waits_for_service'
  /** The last owner keeps the owner role. */
  | 'kept_last_owner';

export interface AppliedRole {
  readonly account: Account;
  readonly outcome: RoleOutcome;
}

/** Applies the account-service role of the member's church to the member, by the rules above. */
export function applyAccountRole(ctx: AppContext, account: Account, identity: Pick<AccountIdentity, 'roles'>): AppliedRole {
  if (!ctx.config.rolesFromAccount) return { account, outcome: 'off' };
  const church = ctx.churches.getById(account.churchId);
  const given = church !== undefined ? identity.roles?.[church.slug] : undefined;
  if (church === undefined || given === undefined) {
    ctx.log.info('account role: the church account sent no role for this church, role kept', { role: account.role });
    return { account, outcome: 'no_role' };
  }
  const wanted = ROLE_FROM_ACCOUNT[given];
  if (wanted === account.role) {
    return { account: ctx.accounts.setRoleKept(account.id, null), outcome: 'unchanged' };
  }
  const lower = RANK[wanted] < RANK[account.role];
  if (lower && ctx.live.isRunning(church.id)) {
    ctx.log.info('account role: a lower role waits until the live service has stopped', { church: church.slug, from: account.role, to: wanted });
    return { account, outcome: 'waits_for_service' };
  }
  if (account.role === 'owner' && account.disabledAt === null && ctx.accounts.countOwners(church.id) <= 1) {
    ctx.log.warn('account role: the church account would leave the church without an owner; the last owner keeps the role', {
      church: church.slug,
      wanted,
    });
    return { account: ctx.accounts.setRoleKept(account.id, wanted), outcome: 'kept_last_owner' };
  }
  ctx.accounts.setRole(account.id, wanted);
  const updated = ctx.accounts.setRoleKept(account.id, null);
  ctx.log.info('account role: role set from the church account', { church: church.slug, from: account.role, to: wanted });
  return { account: updated, outcome: 'changed' };
}

/** Whether this member's role is set at the account service (shown, not edited, on the team page). */
export function roleFromAccount(ctx: AppContext, account: Pick<Account, 'accountSub'>): boolean {
  return ctx.config.rolesFromAccount && account.accountSub !== null;
}
