/**
 * Sign-in with the church account (single sign-on), on the team app's host:
 *
 *   GET  /auth/login               → the account service (code flow with PKCE)
 *   GET  /auth/callback            ← back from it: the team member signs in
 *   GET  /auth/switch              → sign out at the account service, to use another account
 *   POST /auth/backchannel-logout  ← the account service: this person signed out elsewhere
 *
 * The app's own sign-out (POST /api/auth/sign-out) also answers with the
 * address that ends the account session (RP-initiated logout). Nothing here
 * exists while ACCOUNT_ISSUER, ACCOUNT_CLIENT_ID and ACCOUNT_CLIENT_SECRET are
 * unset. Every refusal goes back to the team sign-in page with
 * `?account=<reason>`, where the page says what happened in the team's
 * language and offers today's sign-in while LOCAL_SIGNIN is on.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.ts';
import { AccountUnreachableError, type AccountSignIn, type PendingSignIn } from '../auth/account-sso.ts';
import { memberFor } from '../auth/account-members.ts';
import { setSessionCookie } from '../auth/guard.ts';

const PENDING_COOKIE = 'sv_account_login';
const LIMIT = { rateLimit: { max: 30, timeWindow: '1 minute' } };

/** What the sign-in page is told when the account sign-in did not end in a session. */
export type AccountNotice = 'unreachable' | 'expired' | 'cancelled' | 'failed' | 'no_app' | 'no_email' | 'unknown' | 'disabled' | 'no_church' | 'unknown_church' | 'church_refused';

/** A path on the team app to return to: only a plain local path, never another site. */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.startsWith('/auth/') || next.startsWith('/api/')) return '/';
  return next.slice(0, 300);
}

function readPending(request: FastifyRequest): PendingSignIn | undefined {
  const raw = request.cookies[PENDING_COOKIE];
  if (raw === undefined) return undefined;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid) return undefined;
  try {
    const parsed = JSON.parse(unsigned.value) as Partial<PendingSignIn>;
    if (typeof parsed.verifier !== 'string' || typeof parsed.state !== 'string' || typeof parsed.nonce !== 'string') return undefined;
    return { verifier: parsed.verifier, state: parsed.state, nonce: parsed.nonce, next: safeNext(parsed.next) };
  } catch {
    return undefined;
  }
}

export function registerAccountSignInRoutes(app: FastifyInstance, ctx: AppContext): void {
  const sso = ctx.accountSignIn;
  if (sso === null) return;
  const teamHome = ctx.config.teamOrigin ?? `${ctx.config.publicBaseUrl}/team`;
  const cookieOptions = { path: '/auth', httpOnly: true, sameSite: 'lax' as const, secure: ctx.config.isProduction, signed: true };

  /** Back to the team sign-in page with a notice. */
  const toSignIn = (reply: FastifyReply, notice: AccountNotice): FastifyReply => reply.redirect(`${teamHome}/?account=${notice}`);

  app.get('/auth/login', { config: LIMIT }, async (request, reply) => {
    const { next } = request.query as { next?: string };
    // The sign-in must start where it ends (the callback is on the team host): its cookie is that host's own.
    if (ctx.config.teamOrigin !== null && request.host.toLowerCase() !== new URL(ctx.config.teamOrigin).host.toLowerCase()) {
      return reply.redirect(`${ctx.config.teamOrigin}/auth/login${typeof next === 'string' ? `?next=${encodeURIComponent(safeNext(next))}` : ''}`);
    }
    try {
      const { url, pending } = await sso.start(safeNext(next));
      reply.setCookie(PENDING_COOKIE, JSON.stringify(pending), { ...cookieOptions, maxAge: 600 });
      return await reply.header('Cache-Control', 'no-store').redirect(url);
    } catch (err) {
      ctx.log.warn('account sign-in: could not start', { error: String(err) });
      return toSignIn(reply, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
    }
  });

  app.get('/auth/callback', { config: LIMIT }, async (request, reply) => {
    const pending = readPending(request);
    reply.clearCookie(PENDING_COOKIE, { path: '/auth' });
    if (!pending) return toSignIn(reply, 'expired');
    const query = request.query as { error?: string };
    if (typeof query.error === 'string') return toSignIn(reply, 'cancelled');
    let identity;
    try {
      identity = await sso.finish(new URL(request.url, sso.redirectUri), pending);
    } catch (err) {
      // Never the query or the tokens in the log: only what kind of failure it was.
      ctx.log.warn('account sign-in: the code exchange failed', { error: err instanceof Error ? err.name : 'error' });
      return toSignIn(reply, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
    }
    const outcome = memberFor(ctx, identity);
    if (!outcome.ok) {
      ctx.log.info('account sign-in refused', { reason: outcome.reason });
      return toSignIn(reply, outcome.reason);
    }
    const ua = request.headers['user-agent'];
    const { token } = ctx.sessions.create({
      accountId: outcome.account.id,
      userAgent: typeof ua === 'string' ? ua.slice(0, 400) : null,
      ip: request.ip,
      account: { sub: identity.sub, sid: identity.sid, idToken: identity.idToken, refreshToken: identity.refreshToken },
    });
    setSessionCookie(reply, token, ctx.config.isProduction);
    const target = pending.next !== '/' ? pending.next : ctx.config.teamOrigin !== null ? '/' : '/team';
    return reply.header('Cache-Control', 'no-store').redirect(target);
  });

  // The person has no access with this account: end the account session so another one can sign in.
  app.get('/auth/switch', { config: LIMIT }, async (_request, reply) => {
    try {
      return await reply.redirect(await sso.endSessionUrl(null));
    } catch {
      return toSignIn(reply, 'unreachable');
    }
  });

  // Server to server: no cookies, no redirects; 200 when done, 400 for a token that does not verify.
  void app.register((scope, _opts, done) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });
    scope.post('/auth/backchannel-logout', async (request, reply) => {
      const body = request.body as { logout_token?: unknown } | null;
      const token = typeof body?.logout_token === 'string' ? body.logout_token : '';
      try {
        const { sub, sid } = await sso.verifyLogoutToken(token);
        const ended = ctx.sessions.revokeForLogout(sub, sid);
        ctx.log.info('account back-channel logout', { ended });
        return await reply.header('Cache-Control', 'no-store').status(200).send();
      } catch (err) {
        ctx.log.warn('account back-channel logout refused', { error: err instanceof Error ? err.name : 'error' });
        return reply.header('Cache-Control', 'no-store').status(400).send({ error: 'invalid_request' });
      }
    });
    done();
  });
}

/** The address that ends the account session for this app session, or null when there is none (or it cannot be built now). */
export async function accountEndSessionUrl(sso: AccountSignIn | null, idToken: string | null): Promise<string | null> {
  if (sso === null || idToken === null) return null;
  try {
    return await sso.endSessionUrl(idToken);
  } catch {
    return null;
  }
}
