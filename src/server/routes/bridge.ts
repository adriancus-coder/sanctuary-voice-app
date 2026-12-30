/**
 * The bridge to the church's worship app.
 *
 * Server-to-server wire (called by the worship app's server; described from its
 * side in adriancus-coder/worship-app docs/BRIDGE.md). Answers are
 * `{ ok: true, … }` or `{ ok: false, error: '<code>' }`:
 *
 *   POST /api/bridge/pair      { code, churchName }            → pairingToken, svOrgId, svOrgName
 *   GET  /api/bridge/events    Bearer pairingToken             → the church's single live service
 *   POST /api/bridge/connect   Bearer pairingToken { svEventId, worshipEventName } → bridgeToken …
 *   POST /api/bridge/unpair    Bearer pairingToken
 *   POST /api/bridge/programs  Bearer pairingToken { programs } → the coming programs, for the participant page
 *   POST /api/bridge/exchange  { code }                        → bridgeToken … (connect with a typed code)
 *   POST /api/bridge/revoke    Bearer bridgeToken
 *   GET  /api/bridge/status    Bearer bridgeToken
 *
 * Team side (signed in): pairing code, connection code, status, unpair,
 * disconnect — under /api/bridge/pair-code and /api/team/bridge.
 *
 * Public: a prepared song voice, fetched by a listener's phone.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { notFound } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireOwner, requireTeam } from '../auth/guard.ts';
import type { BridgeConnection } from '../bridge/store.ts';

const WIRE_LIMIT = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
/** Guessing a 6-character code must not be practical. */
const CODE_LIMIT = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } };

/** NEXT-PROGRAM: name, date and time only; nothing else of the worship app's event is taken. */
const programSchema = z.object({
  name: z.string().trim().min(1).max(120),
  date: z.iso.date(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  startsAt: z.int().nonnegative(),
  timeZone: z.string().max(64).refine(isTimeZone),
});
const programsSchema = z.object({ programs: z.array(programSchema).max(20) });
function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function bearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}
const fail = (reply: FastifyReply, status: number, error: string): FastifyReply => reply.code(status).send({ ok: false, error });
const bodyOf = (request: FastifyRequest): Record<string, unknown> => (typeof request.body === 'object' && request.body !== null ? (request.body as Record<string, unknown>) : {});

export function registerBridgeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const languagesOf = (churchId: string): string[] => ctx.churchLanguages.list(churchId).map((l) => l.code);
  const spentUntil = (): string | null => {
    const until = ctx.textQuota.spentUntil;
    return until !== null ? new Date(until).toISOString() : null;
  };

  /** The body of a successful exchange or paired connect. */
  const grant = (churchId: string, pairingId: string | null, eventName: string): Record<string, unknown> => {
    const made = ctx.bridgeStore.createConnection(churchId, pairingId, eventName);
    return { ok: true, bridgeToken: made.token, svEventId: churchId, targetLanguages: languagesOf(churchId), expiresAt: made.expiresAtMs };
  };

  // ── Wire: pairing ────────────────────────────────────────────────────────
  app.post('/api/bridge/pair', CODE_LIMIT, (request, reply) => {
    const body = bodyOf(request);
    const used = ctx.bridgeStore.consumeCode(body['code'], 'pair');
    if (typeof used === 'string') return fail(reply, used === 'invalid_code' ? 404 : 400, used);
    const church = ctx.churches.getById(used.churchId);
    if (!church) return fail(reply, 404, 'invalid_code');
    const worshipName = typeof body['churchName'] === 'string' ? body['churchName'] : '';
    const { token } = ctx.bridgeStore.createPairing(church.id, worshipName);
    ctx.log.info('worship app paired', { churchId: church.id });
    return reply.send({ ok: true, pairingToken: token, svOrgId: church.id, svOrgName: church.name, expiresAt: null });
  });

  app.get('/api/bridge/events', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const pairing = token !== null ? ctx.bridgeStore.pairingByToken(token) : undefined;
    if (!pairing) return fail(reply, 401, 'unpaired');
    const church = ctx.churches.getById(pairing.churchId);
    if (!church) return fail(reply, 401, 'unpaired');
    // A church has one live service: it is the only event, live while it runs.
    const snapshot = ctx.live.snapshot(church.id);
    return reply.send({
      ok: true,
      events: [{ svEventId: church.id, name: church.name, startsAt: snapshot.startedAtMs ?? Date.now(), status: snapshot.running ? 'live' : 'planned', targetLanguages: languagesOf(church.id) }],
    });
  });

  app.post('/api/bridge/connect', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const pairing = token !== null ? ctx.bridgeStore.pairingByToken(token) : undefined;
    if (!pairing) return fail(reply, 401, 'unpaired');
    const body = bodyOf(request);
    if (body['svEventId'] !== pairing.churchId) return fail(reply, 404, 'unknown_event');
    const eventName = typeof body['worshipEventName'] === 'string' ? body['worshipEventName'] : '';
    return reply.send(grant(pairing.churchId, pairing.id, eventName));
  });

  app.post('/api/bridge/unpair', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const pairing = token !== null ? ctx.bridgeStore.pairingByToken(token) : undefined;
    if (!pairing) return fail(reply, 401, 'unpaired');
    ctx.bridgeStore.releasePairing(pairing.churchId, pairing.id);
    return reply.send({ ok: true });
  });

  app.post('/api/bridge/programs', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const pairing = token !== null ? ctx.bridgeStore.pairingByToken(token) : undefined;
    if (!pairing) return fail(reply, 401, 'unpaired');
    const body = programsSchema.safeParse(request.body);
    if (!body.success) return fail(reply, 400, 'invalid_programs');
    ctx.bridgeStore.setPrograms(pairing.id, body.data.programs);
    return reply.send({ ok: true, count: body.data.programs.length });
  });

  // ── Wire: one event ──────────────────────────────────────────────────────
  app.post('/api/bridge/exchange', CODE_LIMIT, (request, reply) => {
    const used = ctx.bridgeStore.consumeCode(bodyOf(request)['code'], 'connect');
    if (typeof used === 'string') return fail(reply, used === 'invalid_code' ? 404 : 400, used);
    return reply.send(grant(used.churchId, null, ''));
  });

  app.post('/api/bridge/revoke', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const connection = token !== null ? ctx.bridgeStore.connectionByToken(token) : undefined;
    if (!connection) return fail(reply, 404, 'inactive');
    ctx.bridgeStore.revokeConnection(connection.churchId, connection.id);
    ctx.bridge.drop(connection.churchId, [connection.id]);
    return reply.send({ ok: true });
  });

  app.get('/api/bridge/status', WIRE_LIMIT, (request, reply) => {
    const token = bearer(request);
    const connection = token !== null ? ctx.bridgeStore.connectionByToken(token) : undefined;
    if (!connection) return fail(reply, 401, 'inactive');
    return reply.send({
      ok: true,
      connected: true,
      svEventId: connection.churchId,
      targetLanguages: languagesOf(connection.churchId),
      expiresAt: Date.parse(connection.expiresAt),
      lastSeenAt: connection.lastSeenAt !== null ? Date.parse(connection.lastSeenAt) : null,
      // Song lyrics cannot be translated while the text model's daily quota is spent: until when (ms), else null.
      songTranslation: { available: ctx.songs.canTranslate && ctx.textQuota.open, quotaSpentUntil: ctx.textQuota.spentUntil },
    });
  });

  // ── Team side ────────────────────────────────────────────────────────────
  /** The one-time code the owner types into the worship app's settings to pair the church. */
  app.post('/api/bridge/pair-code', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    return reply.send({ ok: true, ...ctx.bridgeStore.createCode(account.churchId, 'pair') });
  });

  /** A code for connecting one worship event without pairing ("Conectează cu cod" in the worship app). */
  app.post('/api/team/bridge/connect-code', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send({ ok: true, ...ctx.bridgeStore.createCode(account.churchId, 'connect') });
  });

  const view = (c: BridgeConnection) => ({ id: c.id, eventName: c.eventName, connectedAt: c.createdAt, expiresAt: c.expiresAt, online: ctx.bridge.isConnected(c.churchId, c.id) });

  app.get('/api/team/bridge', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const churchId = account.churchId;
    return reply.send({
      pairings: ctx.bridgeStore.pairings(churchId).map((p) => ({ id: p.id, worshipName: p.worshipName, pairedAt: p.createdAt, lastSeenAt: p.lastSeenAt })),
      // Only connections whose worship app is, or may come back, online are of interest to the team.
      connections: ctx.bridgeStore.connections(churchId).map(view),
      online: ctx.bridge.isConnected(churchId),
      songs: ctx.songs.status(churchId),
      // While the text model's daily quota is spent, songs cannot be translated: until when.
      quotaSpentUntil: spentUntil(),
      canTranslate: ctx.songs.canTranslate,
      canVoice: ctx.songs.canVoice,
      sendText: ctx.churchSettings.get(churchId).bridgeText,
      pauseAtSongs: ctx.churchSettings.get(churchId).pauseAtSongs,
      songOriginal: ctx.churchSettings.get(churchId).songOriginal,
    });
  });

  app.patch('/api/team/bridge', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ sendText: z.boolean().optional(), pauseAtSongs: z.boolean().optional(), songOriginal: z.boolean().optional() }), request.body);
    const settings = ctx.churchSettings.update(account.churchId, { bridgeText: body.sendText, pauseAtSongs: body.pauseAtSongs, songOriginal: body.songOriginal });
    if (body.sendText !== undefined) ctx.bridge.refresh(account.churchId);
    if (body.pauseAtSongs !== undefined) ctx.songPause.refresh(account.churchId);
    // Turned off mid-song: the original leaves the room at once; turned on: it joins the song on screen.
    if (body.songOriginal !== undefined) ctx.syncSongOriginal(account.churchId);
    return reply.send({ ok: true, sendText: settings.bridgeText, pauseAtSongs: settings.pauseAtSongs, songOriginal: settings.songOriginal });
  });

  app.post('/api/team/bridge/unpair', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(z.object({ pairingId: z.string().min(1).max(64) }), request.body);
    const dropped = ctx.bridgeStore.revokePairing(account.churchId, body.pairingId);
    ctx.bridge.drop(account.churchId, dropped);
    return reply.send({ ok: true });
  });

  app.post('/api/team/bridge/disconnect', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ connectionId: z.string().min(1).max(64) }), request.body);
    if (ctx.bridgeStore.revokeConnection(account.churchId, body.connectionId)) ctx.bridge.drop(account.churchId, [body.connectionId]);
    return reply.send({ ok: true });
  });

  // ── Public: a prepared song voice ───────────────────────────────────────
  app.get('/api/churches/:slug/songs/:hash/:lang', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, (request, reply) => {
    const params = request.params as { slug: string; hash: string; lang: string };
    const church = ctx.churches.getBySlug(params.slug);
    const wav = church ? ctx.songs.wav(church.id, params.hash, params.lang) : undefined;
    if (!wav) throw notFound('No such song voice.');
    // Kept only for the service, so phones must not keep it either.
    return reply.header('content-type', 'audio/wav').header('cache-control', 'private, no-store').send(wav);
  });
}
