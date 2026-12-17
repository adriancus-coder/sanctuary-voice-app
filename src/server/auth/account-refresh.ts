/**
 * Re-reads, in the background, the access of every team session started
 * through the account service, with its refresh token (INTEGRATION.md,
 * section 6). The browser is never involved: the operator's page, its
 * microphone and the live service carry on untouched while this runs.
 *
 *   - the provider refuses the refresh (signed out there, account disabled):
 *     the session ends;
 *   - the new token no longer lists the team member's church, or the member
 *     was disabled here: the session ends;
 *   - the account service cannot be reached: nothing changes, it is tried
 *     again at the next round (a refresh is never a reason to stop a service);
 *   - otherwise, with ROLES_FROM_ACCOUNT on, the role follows the one set at
 *     the account service (account-roles.ts), without signing anyone out.
 */
import type { AppContext } from '../context.ts';
import type { AccountSignIn } from './account-sso.ts';
import { mayUseChurch, syncChurchInfo } from './account-members.ts';
import { applyAccountRole } from './account-roles.ts';

/** How often the work list is looked at. */
export const REFRESH_ROUND_MS = 5 * 60 * 1000;
/** How old a session's access may be before it is read again (the provider's tokens live an hour). */
export const REFRESH_AFTER_MS = 45 * 60 * 1000;

export interface RefreshRound {
  readonly refreshed: number;
  readonly ended: number;
  readonly unreachable: number;
}

export class AccountRefresher {
  readonly #ctx: AppContext;
  readonly #sso: AccountSignIn;
  #running = false;

  constructor(ctx: AppContext, sso: AccountSignIn) {
    this.#ctx = ctx;
    this.#sso = sso;
  }

  /** One round: every session whose access is older than REFRESH_AFTER_MS. */
  async round(now: Date = new Date()): Promise<RefreshRound> {
    const result = { refreshed: 0, ended: 0, unreachable: 0 };
    if (this.#running) return result;
    this.#running = true;
    try {
      const due = this.#ctx.sessions.dueForRefresh(new Date(now.getTime() - REFRESH_AFTER_MS), now);
      for (const session of due) {
        if (session.refreshToken === null) {
          // Nothing to refresh with; the session ends at its own time (12 h).
          this.#ctx.sessions.markRefreshTried(session.id, now);
          continue;
        }
        const outcome = await this.#sso.refresh(session.refreshToken);
        if (outcome.kind === 'unreachable') {
          result.unreachable++;
          this.#ctx.sessions.markRefreshTried(session.id, now);
          this.#ctx.log.warn('account refresh: account service unreachable, session kept', { error: outcome.error });
          continue;
        }
        const account = this.#ctx.accounts.getById(session.accountId);
        const keep =
          outcome.kind === 'ok' &&
          outcome.identity.sub === session.sub &&
          account?.disabledAt === null &&
          outcome.identity.churches !== null &&
          mayUseChurch(this.#ctx, account, outcome.identity.churches);
        if (!keep) {
          result.ended++;
          this.#ctx.sessions.revokeById(session.id);
          this.#ctx.log.info('account refresh: access ended, session signed out', { reason: outcome.kind === 'ended' ? 'refused' : 'no access' });
          continue;
        }
        result.refreshed++;
        this.#ctx.sessions.saveRefreshed(session.id, { idToken: outcome.identity.idToken, refreshToken: outcome.identity.refreshToken }, now);
        const updated = this.#ctx.accounts.updateFromAccount(account.id, {
          ...(outcome.identity.name !== null ? { displayName: outcome.identity.name } : {}),
          ...(outcome.identity.email !== null && outcome.identity.emailVerified ? { email: outcome.identity.email } : {}),
        });
        syncChurchInfo(this.#ctx, updated, outcome.identity);
        applyAccountRole(this.#ctx, updated, outcome.identity);
      }
    } finally {
      this.#running = false;
    }
    return result;
  }

  /** Runs a round every REFRESH_ROUND_MS; returns the function that stops it. */
  start(): () => void {
    const timer = setInterval(() => {
      this.round().catch((err: unknown) => {
        this.#ctx.log.warn('account refresh round failed', { error: String(err) });
      });
    }, REFRESH_ROUND_MS);
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  }
}
