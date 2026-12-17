/**
 * WORSHIP-TRANSLATE-PANEL: the live translation run from the worship app's
 * operator screen, in the same tab.
 *
 *   POST /api/bridge/operator-panel   Bearer pairingToken  { sub, churchKey, origin }
 *        (the worship app's server, each time its operator screen loads)
 *        → { ok: true, allowed: true, role, url, expiresAt }   the panel's address with a one-time code
 *        → { ok: true, allowed: false, reason }                nothing is shown there
 *        → 401 { ok: false, error: 'unpaired' }
 *
 *   POST /api/team/worship-panel/session  { code }
 *        (the panel page, framed by the worship app) → a team session cookie
 *        for that person, and the origin it may talk to.
 *
 * Sanctuary Voice decides who sees the panel: only an owner or operator of the
 * paired church (whose address is the worship app's church key), matched by
 * their church-account `sub`, never a guest, a disabled member or someone of
 * another church. The panel itself is the team app's own code (live session,
 * microphone, realtime channel), so the service, its Stop and its state are the
 * same as on the team's Live screen.
 *
 * The panel page may be framed only by the origin its code was given for
 * (`frame-ancestors`); every other page keeps `frame-ancestors 'self'`.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import type { Account } from '../auth/accounts.ts';
import { AppError } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { currentAuth, setSessionCookie } from '../auth/guard.ts';
import { PanelGrants } from '../bridge/panel-grants.ts';
import { clientMeta, viewAccount } from './auth.ts';

/** The panel page, as a team page name and as the address on the team's own host. */
export const PANEL_PAGES: readonly string[] = Object.freeze(['/team/worship-panel', '/worship-panel']);

const grantBody = z.object({
  sub: z.string().min(1).max(255),
  churchKey: z.string().min(1).max(120),
  origin: z.string().min(1).max(200),
});

function bearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}

/** An http(s) origin exactly ("https://worship.sanctuaryvoice.com"), or null. */
export function cleanOrigin(input: string): string | null {
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Whether this team member may run the service from the worship app. */
export function mayRunPanel(account: Account, churchId: string): boolean {
  return account.churchId === churchId && account.disabledAt === null && (account.role === 'owner' || account.role === 'operator');
}

export function registerWorshipPanelRoutes(app: FastifyInstance, ctx: AppContext, grants: PanelGrants = new PanelGrants()): void {
  app.post('/api/bridge/operator-panel', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, (request, reply) => {
    const token = bearer(request);
    const pairing = token !== null ? ctx.bridgeStore.pairingByToken(token) : undefined;
    const church = pairing ? ctx.churches.getById(pairing.churchId) : undefined;
    if (!pairing || !church) return reply.code(401).send({ ok: false, error: 'unpaired' });
    const parsed = grantBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: 'invalid_request' });
    const origin = cleanOrigin(parsed.data.origin);
    if (origin === null) return reply.code(400).send({ ok: false, error: 'invalid_origin' });
    // The same church on both sides: the worship app's church key is this church's address.
    if (parsed.data.churchKey.trim().toLowerCase() !== church.slug.toLowerCase()) {
      return reply.send({ ok: true, allowed: false, reason: 'other_church' });
    }
    const account = ctx.accounts.getInChurchByAccountSub(church.id, parsed.data.sub);
    if (account === undefined) return reply.send({ ok: true, allowed: false, reason: 'not_member' });
    if (!mayRunPanel(account, church.id)) return reply.send({ ok: true, allowed: false, reason: 'role' });
    const made = grants.issue({ accountId: account.id, churchId: church.id, origin });
    const url = `${ctx.config.teamUrl}/worship-panel?c=${encodeURIComponent(made.code)}`;
    return reply.send({ ok: true, allowed: true, role: account.role, url, expiresAt: made.expiresAtMs });
  });

  app.post('/api/team/worship-panel/session', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (request, reply) => {
    const body = parseBody(z.object({ code: z.string().min(1).max(128) }), request.body);
    const grant = grants.consume(body.code);
    if (grant === null) throw new AppError(401, 'panel_code', 'This panel link has expired. Open the page again.');
    // Read again now: the role may have changed since the code was given.
    const account = ctx.accounts.getById(grant.accountId);
    if (account === undefined || !mayRunPanel(account, grant.churchId)) throw new AppError(403, 'panel_role', 'Only an owner or operator can run the translation.');
    // Already signed in here as the same person: keep that session.
    const auth = currentAuth(ctx, request);
    if (auth?.account.id !== account.id) {
      const { token } = ctx.sessions.create({ accountId: account.id, ...clientMeta(request) });
      setSessionCookie(reply, token, ctx.config.isProduction);
    }
    ctx.log.info('worship panel opened', { churchId: account.churchId });
    return reply.send({ ok: true, account: viewAccount(ctx, account), parentOrigin: grant.origin });
  });

  // The panel page may be framed by the worship app whose code it carries; nothing else changes.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.method !== 'GET') return payload;
    const [path = '', query = ''] = request.url.split('?', 2);
    if (!PANEL_PAGES.includes(path.replace(/\/+$/, ''))) return payload;
    const code = new URLSearchParams(query).get('c');
    const origin = code !== null ? grants.originOf(code) : null;
    if (origin !== null) void reply.header('Content-Security-Policy', `frame-ancestors 'self' ${origin}`);
    return payload;
  });
}
