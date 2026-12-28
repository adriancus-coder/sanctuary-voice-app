/**
 * Team and church-settings routes under /api/team. Viewing the team is open to
 * any signed-in member; changing it — inviting, roles, disabling, revoking
 * sessions and passkeys, renaming the church — is owner-only. The last active
 * owner cannot be removed, demoted or disabled, so a church is never left
 * without one.
 */
import { SILENCE_MODES } from '../../lib/silence-saving.ts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireAuth, requireOwner, requireTeam } from '../auth/guard.ts';
import { roleFromAccount } from '../auth/account-roles.ts';
import { isEmail, normaliseEmail } from '../auth/tokens.ts';
import { invitationEmail } from '../mail/templates.ts';
import QRCode from 'qrcode';
import { nativeName, listenLine } from '../../i18n/resolve.ts';
import { listenerLanguages } from './listener.ts';
import { MAX_SPEAKER_LANGUAGES, type ChurchLanguage, type ChurchSettings } from '../churches/languages.ts';
import { nextQuotaReset, quotaDay } from '../ai/quota.ts';

/** The settings as stored, plus the speaker languages actually in use (the default when none are set). */
function withSpeakerDefault(ctx: AppContext, churchId: string, settings: ChurchSettings): ChurchSettings & { speakerLanguagesInUse: readonly string[] } {
  return { ...settings, speakerLanguagesInUse: ctx.live.speakerLanguages(churchId) };
}

/** Adds the name the team sees: the church's own name for it, else the language's name in itself. */
function withDisplayName(l: ChurchLanguage): ChurchLanguage & { displayName: string } {
  return { ...l, displayName: l.nativeName ?? nativeName(l.code) };
}

const LANGUAGE_CODE = z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i);
const MAX_LANGUAGES = 40;

/** What follows any change to a church's event languages, during a service or not. */
function languagesChanged(ctx: AppContext, churchId: string): void {
  // New languages need their quick signals prepared; this runs in the background.
  void ctx.signalService.prepare(churchId).catch(() => undefined);
  // A connected worship app learns the new language list.
  ctx.bridge.refresh(churchId);
  // A language the listener app does not ship gets its interface translated once.
  ctx.interfaceGenerator.ensureAll(churchId);
  // Open phones and team pages update their language lists without a reload.
  ctx.hub.toChurch(churchId, { t: 'languages', languages: listenerLanguages(ctx, churchId) });
}

/** Where the owner changes roles: the account service's home (https://cont.sanctuaryvoice.com). */
function accountHome(ctx: AppContext): string {
  return ctx.config.account?.issuer ?? 'https://cont.sanctuaryvoice.com';
}

export function registerTeamRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/team/members', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const members = ctx.accounts.listByChurch(account.churchId).map((m) => ({
      id: m.id,
      email: m.email,
      displayName: m.displayName,
      role: m.role,
      disabled: m.disabledAt !== null,
      hasPassword: m.hasPassword,
      passkeyCount: ctx.passkeys.countForAccount(m.id),
      isSelf: m.id === account.id,
      joinedViaAccount: m.joinedViaAccountAt !== null,
      churchAccount: m.accountSub !== null,
      newcomer: m.newcomer,
      // ROLES-SIMPLE: set at the account service, shown here, not edited.
      roleFromAccount: roleFromAccount(ctx, m),
      // The role the account asks for but that is kept back so the church keeps an owner.
      roleKept: m.roleKeptWanted,
    }));
    return reply.send({ members, accountUrl: ctx.config.rolesFromAccount ? accountHome(ctx) : null });
  });

  // People made by their first church-account sign-in that no owner has looked at yet (owners only).
  app.get('/api/team/newcomers', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const newcomers = ctx.accounts
      .listNewcomers(account.churchId)
      .map((m) => ({ id: m.id, displayName: m.displayName, email: m.email, role: m.role, joinedAt: m.joinedViaAccountAt }));
    // ROLES-SIMPLE: owners kept as owner because the account would leave the church without one.
    const roleKept = ctx.config.rolesFromAccount
      ? ctx.accounts
          .listByChurch(account.churchId)
          .filter((m) => m.roleKeptWanted !== null)
          .map((m) => ({ id: m.id, displayName: m.displayName, wanted: m.roleKeptWanted }))
      : [];
    return reply.send({ newcomers, roleKept, accountUrl: ctx.config.rolesFromAccount ? accountHome(ctx) : null });
  });

  // "Seen": the notice goes away for these people (all of them when no ids are sent).
  app.post('/api/team/newcomers/seen', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(z.object({ ids: z.array(z.string().max(80)).max(200).optional() }), request.body ?? {});
    const seen = ctx.accounts.markNewcomersSeen(account.churchId, body.ids);
    return reply.send({ seen });
  });

  app.patch('/api/team/church', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(z.object({ name: z.string().min(2).max(80) }), request.body);
    const church = ctx.churches.rename(account.churchId, body.name);
    return reply.send({ church: { id: church.id, slug: church.slug, name: church.name } });
  });

  app.post('/api/team/invitations', async (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(z.object({ email: z.string().refine(isEmail, 'Enter a valid email address.'), role: z.enum(['owner', 'operator']) }), request.body);
    const email = normaliseEmail(body.email);
    const existing = ctx.accounts.getByEmail(email);
    if (existing?.churchId === account.churchId) throw conflict('That person is already on the team.', 'already_member');
    if (existing) throw conflict('That email already has an account.', 'email_taken');
    const { token, invitation } = ctx.invitations.create({ churchId: account.churchId, email: body.email, role: body.role, invitedBy: account.id });
    const church = ctx.churches.getById(account.churchId);
    const acceptUrl = `${ctx.config.teamUrl}/invite?token=${encodeURIComponent(token)}`;
    let emailed = true;
    try {
      await ctx.mailer.send(invitationEmail({ to: body.email, churchName: church?.name ?? 'your church', inviterName: account.displayName, acceptUrl }));
    } catch (err) {
      emailed = false;
      ctx.log.error('invitation email failed', { err: String(err) });
    }
    return reply.status(201).send({
      invitation: { id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt },
      emailed,
    });
  });

  app.get('/api/team/invitations', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const pending = ctx.invitations.listPending(account.churchId).map((i) => ({ id: i.id, email: i.email, role: i.role, createdAt: i.createdAt, expiresAt: i.expiresAt }));
    return reply.send({ invitations: pending });
  });

  app.delete('/api/team/invitations/:id', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const { id } = request.params as { id: string };
    ctx.invitations.revoke(id, account.churchId);
    return reply.send({ ok: true });
  });

  app.patch('/api/team/members/:id', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const { id } = request.params as { id: string };
    const target = ctx.accounts.getById(id);
    if (!target) throw notFound('That team member was not found.');
    if (target.churchId !== account.churchId) throw notFound('That team member was not found.');
    const body = parseBody(z.object({ role: z.enum(['owner', 'operator', 'guest']).optional(), disabled: z.boolean().optional() }), request.body);

    const willBeOwner = body.role ?? target.role;
    const willBeDisabled = body.disabled ?? target.disabledAt !== null;
    const wasActiveOwner = target.role === 'owner' && target.disabledAt === null;
    const losesOwnership = wasActiveOwner && (willBeOwner !== 'owner' || willBeDisabled);
    if (losesOwnership && ctx.accounts.countOwners(account.churchId) <= 1) {
      throw conflict('This is the only owner. Make someone else an owner first.', 'last_owner');
    }

    // ROLES-SIMPLE: a church-account member's role is set at the account service.
    if (body.role !== undefined && body.role !== target.role && roleFromAccount(ctx, target)) {
      throw conflict('This role is set in the church account.', 'role_from_account');
    }

    let updated = target;
    if (body.role !== undefined) {
      updated = ctx.accounts.setRole(id, body.role);
      ctx.accounts.markNewcomersSeen(account.churchId, [id]); // an owner set the role: no longer new
    }
    if (body.disabled !== undefined) {
      updated = ctx.accounts.setDisabled(id, body.disabled);
      if (body.disabled) ctx.sessions.revokeAllForAccount(id); // disabling signs them out
    }
    return reply.send({ member: { id: updated.id, role: updated.role, disabled: updated.disabledAt !== null } });
  });

  app.post('/api/team/members/:id/revoke-sessions', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const { id } = request.params as { id: string };
    const target = ctx.accounts.getById(id);
    if (!target) throw notFound('That team member was not found.');
    if (target.churchId !== account.churchId) throw notFound('That team member was not found.');
    const revoked = ctx.sessions.revokeAllForAccount(id);
    return reply.send({ revoked });
  });

  app.delete('/api/team/members/:id/passkeys', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const { id } = request.params as { id: string };
    const target = ctx.accounts.getById(id);
    if (!target) throw notFound('That team member was not found.');
    if (target.churchId !== account.churchId) throw notFound('That team member was not found.');
    if (!target.hasPassword) throw badRequest('That member has no password, so removing their passkeys would lock them out. Reset their password first.');
    const removed = ctx.passkeys.removeAllForAccount(id);
    return reply.send({ removed });
  });

  // ── The permanent listener address and its QR code ──────────────────────
  // The address is the church's slug and never changes, so one printed code
  // serves every service.
  app.get('/api/team/qr', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const church = ctx.churches.getById(account.churchId);
    if (!church) throw notFound('No church.');
    const url = `${ctx.config.publicBaseUrl}/${church.slug}`;
    // Dark-on-light with a quiet zone, error correction M: prints and scans well.
    const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#15193a', light: '#ffffff' } });
    const lines = ctx.churchLanguages.list(church.id).map((l) => ({ code: l.code, name: l.nativeName ?? nativeName(l.code), line: listenLine(l.code) }));
    return reply.send({ url, address: url.replace(/^https?:\/\//, ''), svg, church: { name: church.name, slug: church.slug }, lines });
  });

  // ── Event languages (the choose-language buttons listeners see) ──────────
  app.get('/api/team/languages', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ languages: ctx.churchLanguages.list(account.churchId).map(withDisplayName) });
  });

  app.put('/api/team/languages', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(
      z.object({
        languages: z
          .array(z.object({ code: LANGUAGE_CODE, nativeName: z.string().min(1).max(40).optional() }))
          .max(MAX_LANGUAGES),
      }),
      request.body,
    );
    const languages = ctx.churchLanguages.set(
      account.churchId,
      body.languages.map((l) => ({ code: l.code, nativeName: l.nativeName ?? null })),
    );
    languagesChanged(ctx, account.churchId);
    return reply.send({ languages: languages.map(withDisplayName) });
  });

  // Adds one language, also while a service runs: everyone already listening
  // carries on, and the phones' pickers offer the new language at once. Any team
  // member running the service may add one; replacing or removing stays with
  // the owner (PUT above), so nobody is cut off mid-service by accident.
  app.post('/api/team/languages', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ code: LANGUAGE_CODE, nativeName: z.string().min(1).max(40).optional() }), request.body);
    const before = ctx.churchLanguages.list(account.churchId);
    if (before.some((l) => l.code === body.code.toLowerCase())) return reply.send({ languages: before.map(withDisplayName) });
    if (before.length >= MAX_LANGUAGES) throw badRequest('This church already has the most languages allowed.', { code: 'too many languages' });
    const languages = ctx.churchLanguages.add(account.churchId, body.code, body.nativeName ?? null);
    languagesChanged(ctx, account.churchId);
    return reply.send({ languages: languages.map(withDisplayName) });
  });

  // ── Text model usage ─────────────────────────────────────────────────────
  /**
   * Requests to the text model today, counted per Pacific day (when Google's
   * daily quota resets), for the whole server: the quota is the Google
   * project's, not a church's. And until when the quota is spent, if it is.
   */
  app.get('/api/team/usage', (request, reply) => {
    requireTeam(ctx, request);
    const now = Date.now();
    const spent = ctx.textQuota.spentUntil;
    return reply.send({
      textRequests: ctx.textUsage.count(quotaDay(now)),
      resetsAt: new Date(nextQuotaReset(now)).toISOString(),
      quotaSpentUntil: spent !== null ? new Date(spent).toISOString() : null,
      configured: ctx.translator !== null,
    });
  });

  // ── Live settings (voice preset, listener limit) ─────────────────────────
  app.get('/api/team/settings', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send({ settings: withSpeakerDefault(ctx, account.churchId, ctx.churchSettings.get(account.churchId)) });
  });

  app.patch('/api/team/settings', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(
      z.object({
        voiceName: z.string().min(1).max(60).nullable().optional(),
        listenerLimit: z.number().int().positive().max(100_000).nullable().optional(),
        requireHeadphones: z.boolean().optional(),
        /** "Arată steaguri la limbi". */
        showFlags: z.boolean().optional(),
        /** The speaker's languages, the usual one first; [] goes back to the default. */
        speakerLanguages: z.array(z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i)).max(MAX_SPEAKER_LANGUAGES).optional(),
        /** USD per engine-minute, for the cost estimate; null = none. */
        engineMinutePrice: z.number().positive().max(100).nullable().optional(),
        /** Engine-minutes a month to be warned about; null = no warning. */
        engineMinutesWarning: z.number().int().positive().max(10_000_000).nullable().optional(),
        /** "Economie la liniște". */
        silenceMode: z.enum(SILENCE_MODES).optional(),
      }),
      request.body,
    );
    const settings = ctx.churchSettings.update(account.churchId, body);
    // A running service follows the new speaker languages at once.
    if (body.silenceMode !== undefined) ctx.live.setSilenceMode(account.churchId, body.silenceMode);
    if (body.speakerLanguages !== undefined) ctx.live.refreshSpeakerLanguages(account.churchId);
    return reply.send({ settings: withSpeakerDefault(ctx, account.churchId, settings) });
  });
}
