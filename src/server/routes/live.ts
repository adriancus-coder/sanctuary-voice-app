/**
 * The live path's HTTP + WebSocket surface.
 *
 *   - operators (signed-in team) start and stop their church's service, read its
 *     state, and mint a LiveKit token to publish the microphone;
 *   - listeners (no account) exchange their chosen language for a LiveKit token
 *     that subscribes to that language's translated track, identified by a device
 *     code;
 *   - everyone connects the app's own realtime channel (`/api/live/ws`) for
 *     state, translated/source text and operator commands. A listener's realtime
 *     connection is also what registers it as a consumer, so a language's engine
 *     session runs only while someone is actually listening to it.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { AppError, notFound, forbidden, tooMany, badRequest } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireAuth, currentAuth, requireTeam } from '../auth/guard.ts';
import { newId, newDeviceCode, nowIso } from '../ids.ts';
import { mintToken, trackName, requireLiveKit } from '../live/livekit.ts';
import type { ConsumerKind } from '../live/service.ts';
import { makeConn, type Conn, type ConnRole } from '../live/realtime.ts';
import { parseClientMessage } from '../live/protocol.ts';
import { toDelivery } from '../live/delay.ts';
import { deriveHealth } from '../live/listener-health.ts';
import { issueListenerTicket, verifyListenerTicket } from '../live/ticket.ts';
import { LISTENER_VOICES, normaliseVoice } from '../../lib/voices.ts';

const LANGUAGE = z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i, 'Not a valid language code.');
const DEVICE_CODE = z.string().regex(/^[0-9A-Za-z]{4,12}$/);
/** A listener's chosen preset voice; absent means the default (the speaker's own voice). */
const VOICE = z.enum(LISTENER_VOICES.map((v) => v.id) as [string, ...string[]]);

const listenBody = z.object({
  language: LANGUAGE,
  deviceCode: DEVICE_CODE.optional(),
  voice: VOICE.nullable().optional(),
});

const wsQuery = z.object({
  church: z.string().min(1),
  // The worship app connects over the Socket.IO `/bridge` with its pairing token,
  // never here; an open `worship` role let anyone keep languages translating.
  role: z.enum(['operator', 'listener', 'line-out']),
  language: LANGUAGE.optional(),
  device: DEVICE_CODE.optional(),
  voice: VOICE.optional(),
  name: z.string().min(1).max(40).optional(),
  /** The key from a line-out link; required for the line-out role. */
  key: z.string().max(64).optional(),
  /** The pass from `POST /listen`; required for the listener role. */
  ticket: z.string().max(128).optional(),
});

function consumerKind(role: ConnRole): ConsumerKind | null {
  return role === 'operator' ? null : role;
}

/** Only the church's own event languages may open (and pay for) an engine session. */
function isChurchLanguage(ctx: AppContext, churchId: string, language: string): boolean {
  return ctx.churchLanguages.list(churchId).some((l) => l.code === language);
}

export function registerLiveRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ── Operator (signed-in team) ───────────────────────────────────────────
  app.post('/api/live/start', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    // DEMO-CHURCH: no Start after the demo's end or at today's limit.
    if (!ctx.live.isRunning(account.churchId)) ctx.demoMinutes.assertMayStart(account.churchId);
    const state = await ctx.live.start(account.churchId);
    // Make sure every quick signal is ready in every language; never blocks Start.
    void ctx.signalService.prepare(account.churchId).catch(() => undefined);
    return reply.send({ state });
  });

  app.post('/api/live/stop', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const state = await ctx.live.stop(account.churchId);
    ctx.delays.clear(account.churchId); // the delay series belongs to the service that just ended
    ctx.help.clearChurch(account.churchId); // and so do the listeners' conversations with the team
    return reply.send({ state });
  });

  /** "Reia acum" / "Pune pauză": the operator overrides the speech pause for the rest of the song on screen. */
  app.post('/api/live/song-pause', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ paused: z.boolean() }), request.body);
    const songPause = body.paused ? ctx.songPause.pause(account.churchId) : ctx.songPause.resume(account.churchId);
    return reply.send({ songPause });
  });

  app.get('/api/live/state', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    // `listeners`: how many listeners are connected now (all a guest sees of them).
    // `demo`: the demo's end date and today's live minutes (DEMO-CHURCH); null for a normal church.
    const demo = ctx.demoMinutes.status(account.churchId);
    return reply.send({
      state: ctx.live.snapshot(account.churchId),
      listeners: ctx.hub.countListeners(account.churchId),
      demo: demo.demoUntil !== null ? demo : null,
    });
  });

  app.get('/api/live/operator-token', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const livekit = requireLiveKit(ctx.config.livekit);
    const minted = await mintToken(livekit, { churchId: account.churchId, identity: account.id, role: 'operator', name: account.displayName });
    return reply.send({ livekit: { url: minted.url, token: minted.token, room: minted.room }, identity: minted.identity });
  });

  /**
   * The operator's monitor: hear a translation in this browser. Subscribe-only
   * and hidden; it opens no realtime channel, so it is not a consumer (it never
   * starts or keeps a paid stream), not a listener (no limit, blocklist, ticket
   * or room command) and not something the worker reads as a microphone.
   */
  app.get('/api/live/monitor-token', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const livekit = requireLiveKit(ctx.config.livekit);
    // Its own identity per tab: the operator's mic identity must stay free, and two tabs must not evict each other.
    const minted = await mintToken(livekit, { churchId: account.churchId, identity: `monitor-${account.id}-${newDeviceCode()}`, role: 'monitor' });
    return reply.send({ livekit: { url: minted.url, token: minted.token, room: minted.room }, identity: minted.identity });
  });

  // ── Listener (no account), by church slug ───────────────────────────────
  app.post('/api/churches/:slug/listen', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const church = ctx.churches.getBySlug(slug);
    if (!church) throw notFound('No church at this address.');
    // DEMO-CHURCH: an ended demo translates for nobody.
    if (ctx.demoMinutes.status(church.id).ended) throw new AppError(403, 'demo_ended', 'The demo of this church has ended.');
    const body = parseBody(listenBody, request.body);
    const livekit = requireLiveKit(ctx.config.livekit);
    const deviceCode = body.deviceCode ?? newDeviceCode();

    if (ctx.blockedDevices.isBlocked(church.id, deviceCode)) throw forbidden('This device has been blocked by the team.');
    const limit = ctx.churchSettings.get(church.id).listenerLimit;
    if (limit !== null && ctx.hub.countListeners(church.id) >= limit && body.deviceCode === undefined) {
      throw tooMany('This service is full. Please ask the team.');
    }
    if (!isChurchLanguage(ctx, church.id, body.language)) {
      throw badRequest('This language is not one of the event languages.', { language: 'not an event language' });
    }
    ctx.deviceHistory.touch(church.id, deviceCode, { language: body.language, newService: body.deviceCode === undefined });

    const minted = await mintToken(livekit, { churchId: church.id, identity: deviceCode, role: 'listener' });
    const voice = normaliseVoice(body.voice);
    const voiceParam = voice !== null ? `&voice=${encodeURIComponent(voice)}` : '';
    return reply.send({
      church: { slug: church.slug, name: church.name },
      deviceCode,
      language: body.language,
      voice,
      livekit: { url: minted.url, token: minted.token, room: minted.room, track: trackName(body.language, voice) },
      realtimePath: `/api/live/ws?church=${encodeURIComponent(church.slug)}&role=listener&language=${encodeURIComponent(body.language)}&device=${encodeURIComponent(deviceCode)}${voiceParam}&ticket=${encodeURIComponent(issueListenerTicket(ctx.config.cookieSecret, church.id, deviceCode))}`,
    });
  });

  // ── The app's own realtime channel ──────────────────────────────────────
  app.get('/api/live/ws', { websocket: true }, (socket: WebSocket, request: FastifyRequest) => {
    const parsed = wsQuery.safeParse(request.query);
    if (!parsed.success) {
      socket.close(1008, 'bad parameters');
      return;
    }
    const query = parsed.data;
    const church = ctx.churches.getBySlug(query.church);
    if (!church) {
      socket.close(1008, 'unknown church');
      return;
    }

    if (query.language !== undefined && !isChurchLanguage(ctx, church.id, query.language)) {
      socket.close(1008, 'unknown language');
      return;
    }

    // An operator connection must be a signed-in owner or operator of this church.
    if (query.role === 'operator') {
      const auth = currentAuth(ctx, request);
      // A guest sees the state through /api/live/state; the operator channel carries the listeners and their details.
      if (auth?.account.churchId !== church.id || auth.account.role === 'guest') {
        socket.close(1008, 'not authorised');
        return;
      }
    }

    // A line-out keeps a language translating with nobody listening, so it needs the team's link.
    if (query.role === 'line-out' && !ctx.churchSettings.isLineOutKey(church.id, query.key)) {
      socket.close(1008, 'not authorised');
      return;
    }

    // A listener comes through /listen (event language, blocked devices, the
    // listener limit), which gives it a ticket for its own device code.
    if (query.role === 'listener' && (query.device === undefined || !verifyListenerTicket(ctx.config.cookieSecret, church.id, query.device, query.ticket))) {
      socket.close(1008, 'not authorised');
      return;
    }

    const deviceCode = query.device ?? newDeviceCode();
    const kind = consumerKind(query.role);
    // A blocked device gets no realtime channel either (it cannot get a token).
    if (kind && ctx.blockedDevices.isBlocked(church.id, deviceCode)) {
      socket.close(1008, 'blocked');
      return;
    }
    const conn: Conn = makeConn({
      id: newId('conn'),
      churchId: church.id,
      role: query.role,
      deviceCode,
      language: query.language ?? null,
      // A chosen voice only makes sense for a phone; line-outs use the default.
      voice: query.role === 'listener' ? normaliseVoice(query.voice) : null,
      // The team's own label for this phone, if they gave it one at an earlier service.
      name: query.name ?? (kind ? (ctx.deviceHistory.get(church.id, deviceCode)?.name ?? null) : null),
      send: (message) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      },
    });
    ctx.hub.add(conn);
    conn.send({ t: 'hello', deviceCode: conn.deviceCode, language: conn.language });
    conn.send({ t: 'state', service: ctx.live.snapshot(church.id) });

    if (kind) {
      ctx.hub.broadcastListeners(church.id); // tell operators a device joined
      if (conn.language) {
        void ctx.live.addConsumer(church.id, conn.language, conn.id, kind, conn.voice).catch((err: unknown) => {
          ctx.log.warn('live addConsumer failed', { churchId: church.id, language: conn.language, error: String(err) });
        });
        // Joining in the middle of a song: show the section being sung, and translate it if nobody was hearing this language.
        const song = ctx.songs.currentFor(church.id, conn.language);
        if (song) conn.send(song);
        if (conn.role === 'listener') void ctx.songs.languageHeard(church.id, conn.language);
      }
    } else {
      // An operator wants the current roster right away.
      conn.send({ t: 'listeners', listeners: ctx.hub.listeners(church.id) });
    }

    socket.on('message', (raw: RawData) => {
      const message = parseClientMessage(raw);
      if (!message) return;
      switch (message.t) {
        case 'ping':
          // Clock alignment: the phone works out the offset from its own send time and ours.
          conn.send({ t: 'pong', c: message.c, s: Date.now() });
          break;
        case 'subscribe': {
          if (!kind) break;
          const next = message.language;
          const nextVoice = conn.role === 'listener' && message.voice !== undefined ? normaliseVoice(message.voice) : conn.voice;
          if (next === conn.language && nextVoice === conn.voice) break;
          if (!isChurchLanguage(ctx, church.id, next)) break; // not an event language: stay on the current one
          if (conn.language) ctx.live.removeConsumer(church.id, conn.language, conn.id, conn.voice);
          conn.language = next;
          conn.voice = nextVoice;
          conn.delivery = null;
          void ctx.live.addConsumer(church.id, next, conn.id, kind, nextVoice).catch((err: unknown) => {
            ctx.log.warn('live resubscribe failed', { churchId: church.id, language: next, error: String(err) });
          });
          conn.send({ t: 'state', service: ctx.live.snapshot(church.id) });
          conn.send(ctx.songs.currentFor(church.id, next) ?? { t: 'song-clear' });
          if (conn.role === 'listener') void ctx.songs.languageHeard(church.id, next);
          ctx.hub.broadcastListeners(church.id);
          break;
        }
        case 'diag':
        case 'problem':
          if (!kind) break;
          ctx.hub.recordDiag(church.id, conn.id, message.state, message.t === 'problem');
          if (message.t === 'problem') ctx.hub.broadcastListeners(church.id);
          else ctx.hub.broadcastListenersSoon(church.id);
          break;
        case 'help':
          if (conn.role !== 'listener') break;
          ctx.help.report(church.id, conn.deviceCode, message);
          ctx.hub.broadcastListenersSoon(church.id);
          break;
        case 'chat': {
          if (conn.role !== 'listener') break;
          const verdict = ctx.help.allowChat(church.id, conn.deviceCode);
          if (verdict !== 'ok') {
            conn.send({ t: 'chat-ack', id: message.id, ok: false, reason: verdict });
            break;
          }
          ctx.help.addListenerMessage(church.id, conn.deviceCode, message.text, conn.language);
          conn.send({ t: 'chat-ack', id: message.id, ok: true });
          ctx.hub.broadcastListeners(church.id);
          break;
        }
        case 'triage': {
          if (conn.role !== 'listener') break;
          const triage = ctx.helpTriage;
          if (triage === null || !ctx.help.allowTriage(church.id, conn.deviceCode)) {
            conn.send({ t: 'triage', issue: null });
            break;
          }
          void triage
            .classify(message.text)
            .then((issue) => {
              conn.send({ t: 'triage', issue });
            })
            .catch((err: unknown) => {
              ctx.log.warn('help triage failed', { churchId: church.id, error: String(err) });
              conn.send({ t: 'triage', issue: null });
            });
          break;
        }
        case 'tone':
          if (!kind) break;
          conn.tone = { played: message.played, atMs: Date.now() };
          ctx.hub.broadcastListeners(church.id);
          break;
        case 'played': {
          // The phone's answer to a timing mark: how long audio takes from here to its speaker.
          if (!kind) break;
          const now = Date.now();
          const delivery = toDelivery(message, now);
          if (!delivery) break;
          conn.delivery = delivery;
          const timing = ctx.live.snapshot(church.id).languages.find((l) => l.language === conn.language && l.voice === conn.voice);
          const translationMs = timing?.latencyMs != null ? timing.latencyMs + timing.lagMs : null;
          ctx.delays.record(church.id, conn.deviceCode, { atMs: now, translationMs, deliveryMs: delivery.totalMs });
          ctx.hub.broadcastListenersSoon(church.id);
          break;
        }
      }
    });

    socket.on('close', () => {
      ctx.hub.remove(church.id, conn.id);
      if (!kind) return;
      if (conn.language) ctx.live.removeConsumer(church.id, conn.language, conn.id, conn.voice);
      ctx.hub.broadcastListeners(church.id);
      if (conn.role === 'listener') recordVisit(ctx, conn);
    });
  });
}

/** Keeps what the operator could see about this visit (30 days), for the device's history. */
function recordVisit(ctx: AppContext, conn: Conn): void {
  try {
    const health = deriveHealth(conn.diag);
    const summary = ctx.delays.summary(conn.churchId, conn.deviceCode);
    ctx.diagnostics.record(conn.churchId, conn.deviceCode, {
      connectedAt: nowIso(new Date(conn.connectedAtMs)),
      disconnectedAt: nowIso(),
      language: conn.language,
      device: health.device,
      status: health.status,
      problem: conn.problem,
      weak: health.weak,
      delaySamples: summary?.samples ?? 0,
      avgDeliveryMs: summary?.avgDeliveryMs ?? null,
      maxDeliveryMs: summary?.maxDeliveryMs ?? null,
    });
  } catch (err) {
    // Never let bookkeeping break a disconnect (e.g. the database closing at shutdown).
    ctx.log.warn('listener visit not recorded', { churchId: conn.churchId, error: String(err) });
  }
}
