/**
 * Which team member a person from the account service is, and whether they
 * may come in. This is the app's own decision (INTEGRATION.md, sections 4–5,
 * with this app's rule that nobody is created here: the church admin adds
 * team members, and the account service only confirms who they are):
 *
 *   1. the app was not given to them (no `apps` entry for this client) → no_app;
 *   2. the team member already linked to this `sub`; or else
 *   3. no verified email in the token → no_email;
 *   4. the team member with this email, not linked yet: linked now, once
 *      (their role stays); already linked to another person → unknown;
 *   5. nobody with that email: the account service gave the app in a church
 *      this app knows (church key = slug) → the member is made there with the
 *      lowest role (operator), linked by `sub` and shown to the owners as new
 *      (ACCOUNT-AUTOCREATE: the owner adds people only at the account
 *      service). No church listed → no_church; only churches this app does
 *      not know → unknown_church;
 *   6. a disabled team member → disabled;
 *   7. the member's church (its slug is the church key) is not among the
 *      churches the token lists → no_church.
 *
 * DEMO-CHURCH: in step 5, when none of the token's churches is known here but
 * the claim `church_info` describes one, that church is made here first (slug =
 * key, name from the claim); a reserved or unusable address → church_refused.
 * The church's demo end date and daily live minutes follow `church_info` at
 * every sign-in and refresh (syncChurchInfo).
 *
 * On success the name and email follow the account service. With
 * ROLES_FROM_ACCOUNT on, the role then follows the one set there
 * (account-roles.ts); off, a role is never changed here and owner rights are
 * never given.
 */
import type { AppContext } from '../context.ts';
import type { Account } from './accounts.ts';
import type { AccountIdentity } from './account-sso.ts';
import { applyAccountRole } from './account-roles.ts';
import type { Church } from '../churches/churches.ts';
import { AppError } from '../errors.ts';

export type Refusal = 'no_app' | 'no_email' | 'unknown' | 'disabled' | 'no_church' | 'unknown_church' | 'church_refused';

export type MemberOutcome = { readonly ok: true; readonly account: Account } | { readonly ok: false; readonly reason: Refusal };

export function memberFor(ctx: AppContext, identity: AccountIdentity): MemberOutcome {
  if (identity.churches === null) return { ok: false, reason: 'no_app' };
  let account = ctx.accounts.getByAccountSub(identity.sub);
  if (!account) {
    if (identity.email === null || !identity.emailVerified) return { ok: false, reason: 'no_email' };
    const byEmail = ctx.accounts.getByEmail(identity.email);
    if (byEmail) {
      if (byEmail.accountSub !== null) return { ok: false, reason: 'unknown' };
      account = ctx.accounts.linkAccountSub(byEmail.id, identity.sub);
    } else {
      const made = joinFromAccount(ctx, identity, identity.email, identity.churches);
      if (!made.ok) return made;
      syncChurchInfo(ctx, made.account, identity);
      return { ok: true, account: applyAccountRole(ctx, made.account, identity).account };
    }
  }
  if (account.disabledAt !== null) return { ok: false, reason: 'disabled' };
  if (!mayUseChurch(ctx, account, identity.churches)) return { ok: false, reason: 'no_church' };
  const updated = ctx.accounts.updateFromAccount(account.id, {
    ...(identity.name !== null ? { displayName: identity.name } : {}),
    ...(identity.email !== null && identity.emailVerified ? { email: identity.email } : {}),
  });
  syncChurchInfo(ctx, updated, identity);
  return { ok: true, account: applyAccountRole(ctx, updated, identity).account };
}

/**
 * DEMO-CHURCH: the member's church takes the demo end date and the daily live
 * minutes the church account sends (claim `church_info`), at every sign-in and
 * background refresh. A token without the claim (an older account service), or
 * without this church in it, changes nothing.
 */
export function syncChurchInfo(ctx: AppContext, account: Account, identity: Pick<AccountIdentity, 'churchInfo'>): void {
  const church = ctx.churches.getById(account.churchId);
  const info = church !== undefined ? identity.churchInfo?.[church.slug] : undefined;
  if (church === undefined || info === undefined) return;
  const updated = ctx.churches.setDemo(church.id, { demoUntil: info.demoUntil, liveMinutesPerDay: info.liveMinutesPerDay });
  if (updated !== undefined && (updated.demoUntil !== church.demoUntil || updated.liveMinutesPerDay !== church.liveMinutesPerDay)) {
    ctx.log.info('church account: demo settings changed', { church: church.slug, demoUntil: updated.demoUntil, liveMinutesPerDay: updated.liveMinutesPerDay });
  }
}

/**
 * A church key this app does not know yet, which the church account describes
 * (claim `church_info`): the church is made here, its address (slug) = the key,
 * its name from the claim. An address the app reserves or cannot use refuses
 * the sign-in (`church_refused`) instead of making the church under another one.
 */
function churchFromAccount(ctx: AppContext, identity: AccountIdentity, churches: readonly string[]): { church: Church } | { refused: true } | null {
  const key = churches.find((k) => identity.churchInfo?.[k] !== undefined);
  const info = key !== undefined ? identity.churchInfo?.[key] : undefined;
  if (key === undefined || info === undefined) return null;
  try {
    const church = ctx.churches.create({ name: info.name, slug: key });
    ctx.log.info('account sign-in: new church made from the church account', { church: church.slug, demoUntil: info.demoUntil });
    return { church };
  } catch (err) {
    if (err instanceof AppError) {
      ctx.log.warn('account sign-in: the church account names a church this app cannot make', { church: key, code: err.code });
      return { refused: true };
    }
    throw err;
  }
}

/** Makes the member in the first church of the token this app knows, with the lowest role. */
function joinFromAccount(ctx: AppContext, identity: AccountIdentity, email: string, churches: readonly string[]): MemberOutcome {
  if (churches.length === 0) return { ok: false, reason: 'no_church' };
  let church = churches.map((key) => ctx.churches.getBySlug(key)).find((c) => c !== undefined);
  if (!church) {
    // DEMO-CHURCH: a church the account service made (a demo, typically) is made here too.
    const made = churchFromAccount(ctx, identity, churches);
    if (made === null) return { ok: false, reason: 'unknown_church' };
    if ('refused' in made) return { ok: false, reason: 'church_refused' };
    church = made.church;
  }
  const displayName = (identity.name ?? email.split('@', 1)[0] ?? email).slice(0, 80);
  const account = ctx.accounts.createFromAccount({ churchId: church.id, email, displayName, sub: identity.sub });
  ctx.log.info('account sign-in: new team member made from the church account', { church: church.slug, role: account.role });
  return { ok: true, account };
}

/** Whether the token's church keys include the team member's church (by its slug). */
export function mayUseChurch(ctx: AppContext, account: Account, churches: readonly string[]): boolean {
  const slug = ctx.churches.getById(account.churchId)?.slug;
  return slug !== undefined && churches.includes(slug);
}
