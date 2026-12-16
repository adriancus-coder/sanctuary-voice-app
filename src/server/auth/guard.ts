/**
 * Session cookie handling and the per-request access checks. The session token
 * lives in a signed, httpOnly cookie; handlers call `requireAuth` (any signed-in
 * team member, a guest included: for what a guest may see), `requireTeam`
 * (owner or operator: everything else) or `requireOwner` (owner only) at the
 * top and get the live
 * account, or a 401/403 is thrown. A disabled account is treated as signed out.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.ts';
import type { Account } from './accounts.ts';
import type { Session } from './sessions.ts';
import { SESSION_TTL_MS } from './sessions.ts';
import { AppError, forbidden, unauthorized } from '../errors.ts';

export const SESSION_COOKIE = 'sv_session';

export function setSessionCookie(reply: FastifyReply, token: string, isProduction: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    signed: true,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Reads and unsigns the session token from the request cookie, if present. */
export function readSessionToken(request: FastifyRequest): string | undefined {
  const raw = request.cookies[SESSION_COOKIE];
  if (raw === undefined) return undefined;
  const result = request.unsignCookie(raw);
  return result.valid ? result.value : undefined;
}

export interface AuthedContext {
  readonly account: Account;
  readonly session: Session;
  readonly token: string;
}

/** Resolves the signed-in account, or undefined. Slides the session's last-seen. */
export function currentAuth(ctx: AppContext, request: FastifyRequest): AuthedContext | undefined {
  const token = readSessionToken(request);
  if (token === undefined) return undefined;
  const session = ctx.sessions.authenticate(token);
  if (!session) return undefined;
  const account = ctx.accounts.getById(session.accountId);
  if (!account) return undefined;
  if (account.disabledAt !== null) return undefined;
  return { account, session, token };
}

export function requireAuth(ctx: AppContext, request: FastifyRequest): AuthedContext {
  const auth = currentAuth(ctx, request);
  if (!auth) throw unauthorized();
  return auth;
}

/** The words a guest gets for anything they may not do (ROLE-GUEST). */
export const GUEST_REFUSAL = 'You are a guest: you can look, not change anything. Ask a church admin for a role.';

/** Whether this role may only look. */
export function isGuest(role: string): boolean {
  return role === 'guest';
}

/**
 * Any team role that may act (owner or operator): a guest gets a 403 with the
 * code `guest`. Use it for everything that changes something or that only the
 * people running the service need (the microphone, listeners, keys).
 */
export function requireTeam(ctx: AppContext, request: FastifyRequest): AuthedContext {
  const auth = requireAuth(ctx, request);
  if (isGuest(auth.account.role)) throw new AppError(403, 'guest', GUEST_REFUSAL);
  return auth;
}

export function requireOwner(ctx: AppContext, request: FastifyRequest): AuthedContext {
  const auth = requireAuth(ctx, request);
  if (auth.account.role !== 'owner') throw forbidden('Only an owner can do this.');
  return auth;
}
