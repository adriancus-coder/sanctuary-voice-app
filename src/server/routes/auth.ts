/**
 * Authentication and account routes under /api/auth.
 *
 * Sign-in is passkey-first with an email+password fallback. Accounts are born
 * only from the first run (which creates the church and its owner) or from an
 * accepted email invitation — there is no self-signup. Sessions are short and
 * revocable; passwords are hashed; the sensitive routes are rate limited.
 * Sign-in with the church account (single sign-on) lives in
 * account-sign-in.ts; while it is configured, LOCAL_SIGNIN=false turns the
 * passkey / password / reset routes here off.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { AppContext } from '../context.ts';
import type { Account } from '../auth/accounts.ts';
import { AppError, badRequest, conflict, notFound, unauthorized } from '../errors.ts';
import { accountEndSessionUrl } from './account-sign-in.ts';
import { parseBody } from '../validate.ts';
import { assertStrongPassword, hashPassword, verifyPassword } from '../auth/password.ts';
import { isEmail, normaliseEmail } from '../auth/tokens.ts';
import { assertValidSlug } from '../churches/churches.ts';
import { clearSessionCookie, currentAuth, requireAuth, setSessionCookie } from '../auth/guard.ts';
import { passwordResetEmail } from '../mail/templates.ts';
import type { AuthenticatorTransportFuture } from '@simplewebauthn/server';

const WAC_COOKIE = 'sv_wac';
const STRICT_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

function setWacCookie(reply: FastifyReply, id: string, isProduction: boolean): void {
  reply.setCookie(WAC_COOKIE, id, { path: '/', httpOnly: true, sameSite: 'lax', secure: isProduction, signed: true, maxAge: 300 });
}
function readWac(request: FastifyRequest): string | undefined {
  const raw = request.cookies[WAC_COOKIE];
  if (raw === undefined) return undefined;
  const r = request.unsignCookie(raw);
  return r.valid ? r.value : undefined;
}

export function viewAccount(ctx: AppContext, account: Account): Record<string, unknown> {
  const church = ctx.churches.getById(account.churchId);
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    role: account.role,
    hasPassword: account.hasPassword,
    passkeyCount: ctx.passkeys.countForAccount(account.id),
    church: church ? { id: church.id, slug: church.slug, name: church.name, demoUntil: church.demoUntil, liveMinutesPerDay: church.liveMinutesPerDay } : null,
  };
}

export function clientMeta(request: FastifyRequest): { userAgent: string | null; ip: string | null } {
  const ua = request.headers['user-agent'];
  return { userAgent: typeof ua === 'string' ? ua.slice(0, 400) : null, ip: request.ip };
}

/**
 * Today's sign-in (passkey, password, reset) is offered unless the church
 * account sign-in is configured and LOCAL_SIGNIN is off.
 */
function requireLocalSignIn(ctx: AppContext): void {
  if (!ctx.config.localSignIn) throw new AppError(403, 'local_signin_off', 'Sign in with your church account.');
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Whether the app needs first-run setup, who (if anyone) is signed in, and which ways of signing in are offered.
  app.get('/api/auth/state', (request, reply) => {
    const auth = currentAuth(ctx, request);
    return reply.send({
      needsFirstRun: ctx.churches.isEmpty(),
      account: auth ? viewAccount(ctx, auth.account) : null,
      signIn: { account: ctx.accountSignIn !== null, local: ctx.config.localSignIn },
    });
  });

  app.get('/api/auth/me', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ account: viewAccount(ctx, account) });
  });

  // First run: create the church and its owner, then sign in.
  app.post('/api/auth/first-run', { config: STRICT_LIMIT }, async (request, reply) => {
    if (!ctx.churches.isEmpty()) throw conflict('This installation is already set up.', 'already_setup');
    const body = parseBody(
      z.object({
        churchName: z.string().min(2).max(80),
        slug: z.string().optional(),
        email: z.string().refine(isEmail, 'Enter a valid email address.'),
        displayName: z.string().min(1).max(80),
        password: z.string(),
      }),
      request.body,
    );
    assertStrongPassword(body.password);
    if (body.slug !== undefined && body.slug.length > 0) assertValidSlug(body.slug);
    const church = ctx.churches.create({ name: body.churchName, ...(body.slug ? { slug: body.slug } : {}) });
    const passwordHash = await hashPassword(body.password);
    const account = ctx.accounts.create({ churchId: church.id, email: body.email, displayName: body.displayName, role: 'owner', passwordHash });
    const meta = clientMeta(request);
    const { token } = ctx.sessions.create({ accountId: account.id, ...meta });
    setSessionCookie(reply, token, ctx.config.isProduction);
    return reply.status(201).send({ account: viewAccount(ctx, account) });
  });

  // Password sign-in (fallback to passkeys).
  app.post('/api/auth/sign-in', { config: STRICT_LIMIT }, async (request, reply) => {
    requireLocalSignIn(ctx);
    const body = parseBody(z.object({ email: z.string(), password: z.string() }), request.body);
    const account = ctx.accounts.getByEmail(normaliseEmail(body.email));
    const hash = account ? ctx.accounts.passwordHashOf(account.id) : null;
    const ok = await verifyPassword(body.password, hash);
    if (!account) throw unauthorized('That email and password do not match.');
    if (!ok || account.disabledAt !== null) throw unauthorized('That email and password do not match.');
    const meta = clientMeta(request);
    const { token } = ctx.sessions.create({ accountId: account.id, ...meta });
    setSessionCookie(reply, token, ctx.config.isProduction);
    return reply.send({ account: viewAccount(ctx, account) });
  });

  // Signs out here; a session from the church account also gets the address that ends the account session.
  app.post('/api/auth/sign-out', async (request, reply) => {
    const auth = currentAuth(ctx, request);
    const idToken = auth ? ctx.sessions.idTokenOf(auth.token) : null;
    if (auth) ctx.sessions.revokeByToken(auth.token);
    clearSessionCookie(reply);
    const endSessionUrl = await accountEndSessionUrl(ctx.accountSignIn, idToken);
    return reply.send({ ok: true, ...(endSessionUrl !== null ? { endSessionUrl } : {}) });
  });

  // ---- Passkey registration (signed in) ---------------------------------
  app.post('/api/auth/passkeys/options', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const existing = ctx.passkeys.listForAccount(account.id);
    const options = await ctx.webauthn.registrationOptions({
      accountId: account.id,
      userName: account.email,
      userDisplayName: account.displayName,
      exclude: existing.map((p) => ({ id: p.credentialId, transports: p.transports as AuthenticatorTransportFuture[] })),
    });
    const id = ctx.challenges.create({ kind: 'register', accountId: account.id, challenge: options.challenge });
    setWacCookie(reply, id, ctx.config.isProduction);
    return reply.send(options);
  });

  app.post('/api/auth/passkeys', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const body = parseBody(z.object({ response: z.unknown(), name: z.string().max(60).optional() }), request.body);
    const pkName = (body.name ?? '').trim();
    const wacId = readWac(request);
    const challenge = wacId ? ctx.challenges.consume(wacId) : undefined;
    reply.clearCookie(WAC_COOKIE, { path: '/' });
    if (!challenge) throw badRequest('That registration expired. Start again.');
    if (challenge.kind !== 'register' || challenge.accountId !== account.id) throw badRequest('That registration expired. Start again.');
    const verified = await ctx.webauthn.verifyRegistration({ response: body.response as RegistrationResponseJSON, expectedChallenge: challenge.challenge });
    if (!verified) throw badRequest('That passkey could not be verified.');
    if (ctx.passkeys.getByCredentialId(verified.credentialId)) throw conflict('That passkey is already registered.', 'passkey_exists');
    const passkey = ctx.passkeys.save({
      accountId: account.id,
      credentialId: verified.credentialId,
      publicKey: verified.publicKey,
      counter: verified.counter,
      transports: verified.transports,
      deviceType: verified.deviceType,
      backedUp: verified.backedUp,
      name: pkName.length > 0 ? pkName : 'Passkey',
    });
    return reply.status(201).send({ passkey: { id: passkey.id, name: passkey.name, createdAt: passkey.createdAt } });
  });

  app.get('/api/auth/passkeys', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const list = ctx.passkeys.listForAccount(account.id).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt }));
    return reply.send({ passkeys: list });
  });

  app.patch('/api/auth/passkeys/:id', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const { id } = request.params as { id: string };
    const pk = ctx.passkeys.getById(id);
    if (!pk) throw notFound('Passkey not found.');
    if (pk.accountId !== account.id) throw notFound('Passkey not found.');
    const body = parseBody(z.object({ name: z.string().min(1).max(60) }), request.body);
    const renamed = ctx.passkeys.rename(id, body.name);
    return reply.send({ passkey: { id: renamed.id, name: renamed.name } });
  });

  app.delete('/api/auth/passkeys/:id', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const { id } = request.params as { id: string };
    const pk = ctx.passkeys.getById(id);
    if (!pk) throw notFound('Passkey not found.');
    if (pk.accountId !== account.id) throw notFound('Passkey not found.');
    // Don't let the account lock itself out: keep at least one sign-in method.
    if (!account.hasPassword && ctx.passkeys.countForAccount(account.id) <= 1) {
      throw conflict('This is your only way to sign in. Set a password first, or add another passkey.', 'last_credential');
    }
    ctx.passkeys.remove(id);
    return reply.send({ ok: true });
  });

  // ---- Passkey authentication (sign in) ---------------------------------
  app.post('/api/auth/passkeys/auth/options', { config: STRICT_LIMIT }, async (request, reply) => {
    requireLocalSignIn(ctx);
    const options = await ctx.webauthn.authenticationOptions({});
    const id = ctx.challenges.create({ kind: 'authenticate', challenge: options.challenge });
    setWacCookie(reply, id, ctx.config.isProduction);
    return reply.send(options);
  });

  app.post('/api/auth/passkeys/auth', { config: STRICT_LIMIT }, async (request, reply) => {
    requireLocalSignIn(ctx);
    const body = parseBody(z.object({ response: z.unknown() }), request.body);
    const response = body.response as AuthenticationResponseJSON;
    const wacId = readWac(request);
    const challenge = wacId ? ctx.challenges.consume(wacId) : undefined;
    reply.clearCookie(WAC_COOKIE, { path: '/' });
    if (!challenge) throw badRequest('That sign-in expired. Start again.');
    if (challenge.kind !== 'authenticate') throw badRequest('That sign-in expired. Start again.');
    const found = ctx.passkeys.getByCredentialId(response.id);
    if (!found) throw unauthorized('That passkey is not recognised.');
    const result = await ctx.webauthn.verifyAuthentication({
      response,
      expectedChallenge: challenge.challenge,
      credential: { id: found.passkey.credentialId, publicKey: found.publicKey, counter: found.passkey.counter, transports: found.passkey.transports as AuthenticatorTransportFuture[] },
    });
    if (!result) throw unauthorized('That passkey could not be verified.');
    ctx.passkeys.updateCounter(found.passkey.id, result.newCounter);
    const account = ctx.accounts.getById(found.passkey.accountId);
    if (!account) throw unauthorized('That account is not available.');
    if (account.disabledAt !== null) throw unauthorized('That account is not available.');
    const meta = clientMeta(request);
    const { token } = ctx.sessions.create({ accountId: account.id, ...meta });
    setSessionCookie(reply, token, ctx.config.isProduction);
    return reply.send({ account: viewAccount(ctx, account) });
  });

  // ---- Password reset ----------------------------------------------------
  app.post('/api/auth/password-reset/request', { config: STRICT_LIMIT }, async (request, reply) => {
    requireLocalSignIn(ctx);
    const body = parseBody(z.object({ email: z.string() }), request.body);
    const account = ctx.accounts.getByEmail(normaliseEmail(body.email));
    // Always the same answer: never reveal whether the address has an account.
    if (!account) return reply.send({ ok: true });
    if (account.disabledAt !== null) return reply.send({ ok: true });
    const token = ctx.resets.create(account.id);
    const church = ctx.churches.getById(account.churchId);
    const resetUrl = `${ctx.config.teamUrl}/reset?token=${encodeURIComponent(token)}`;
    try {
      await ctx.mailer.send(passwordResetEmail({ to: account.email, churchName: church?.name ?? 'your church', resetUrl }));
    } catch (err) {
      ctx.log.error('password reset email failed', { err: String(err) });
    }
    return reply.send({ ok: true });
  });

  app.post('/api/auth/password-reset/confirm', { config: STRICT_LIMIT }, async (request, reply) => {
    requireLocalSignIn(ctx);
    const body = parseBody(z.object({ token: z.string(), password: z.string() }), request.body);
    assertStrongPassword(body.password);
    const accountId = ctx.resets.consume(body.token);
    if (!accountId) throw badRequest('That reset link is invalid or has expired. Request a new one.');
    ctx.accounts.setPassword(accountId, await hashPassword(body.password));
    ctx.sessions.revokeAllForAccount(accountId); // sign out everywhere after a reset
    return reply.send({ ok: true });
  });

  // ---- Set / change own password (signed in) ----------------------------
  app.post('/api/auth/password', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const body = parseBody(z.object({ currentPassword: z.string().optional(), password: z.string() }), request.body);
    assertStrongPassword(body.password);
    if (account.hasPassword) {
      const ok = await verifyPassword(body.currentPassword ?? '', ctx.accounts.passwordHashOf(account.id));
      if (!ok) throw badRequest('Your current password is not correct.', { currentPassword: 'Incorrect.' });
    }
    ctx.accounts.setPassword(account.id, await hashPassword(body.password));
    return reply.send({ ok: true });
  });

  // ---- Invitation accept -------------------------------------------------
  app.get('/api/auth/invitations/:token', (request, reply) => {
    const { token } = request.params as { token: string };
    const invitation = ctx.invitations.findPendingByToken(token);
    if (!invitation) throw notFound('This invitation is invalid or has expired.');
    const church = ctx.churches.getById(invitation.churchId);
    return reply.send({ email: invitation.email, role: invitation.role, churchName: church?.name ?? null });
  });

  app.post('/api/auth/invitations/:token/accept', { config: STRICT_LIMIT }, async (request, reply) => {
    const { token } = request.params as { token: string };
    const invitation = ctx.invitations.findPendingByToken(token);
    if (!invitation) throw notFound('This invitation is invalid or has expired.');
    const body = parseBody(z.object({ displayName: z.string().min(1).max(80), password: z.string().optional() }), request.body);
    if (ctx.accounts.getByEmail(invitation.email)) throw conflict('An account with that email already exists. Sign in instead.', 'email_taken');
    let passwordHash: string | null = null;
    if (body.password !== undefined && body.password.length > 0) {
      assertStrongPassword(body.password);
      passwordHash = await hashPassword(body.password);
    }
    const account = ctx.accounts.create({ churchId: invitation.churchId, email: invitation.email, displayName: body.displayName, role: invitation.role, passwordHash });
    ctx.invitations.markAccepted(invitation.id);
    const meta = clientMeta(request);
    const { token: sessionToken } = ctx.sessions.create({ accountId: account.id, ...meta });
    setSessionCookie(reply, sessionToken, ctx.config.isProduction);
    return reply.status(201).send({ account: viewAccount(ctx, account), needsCredential: passwordHash === null });
  });
}
