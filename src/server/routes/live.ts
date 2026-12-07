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
import { notFound, forbidden, tooMany } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireAuth, currentAuth } from '../auth/guard.ts';
import { newId, newDeviceCode } from '../ids.ts';
import { mintToken, trackName, requireLiveKit } from '../live/livekit.ts';
import { signalText } from '../live/signals.ts';
import type { ConsumerKind } from '../live/service.ts';
import type { Conn, ConnRole, ClientMessage, ServerMessage } from '../live/realtime.ts';

const LANGUAGE = z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i, 'Not a valid language code.');
const DEVICE_CODE = z.string().regex(/^[0-9A-Za-z]{4,12}$/);

const listenBody = z.object({
  language: LANGUAGE,
  deviceCode: DEVICE_CODE.optional(),
});

const wsQuery = z.object({
  church: z.string().min(1),
  role: z.enum(['operator', 'listener', 'line-out', 'worship']),
  language: LANGUAGE.optional(),
  device: DEVICE_CODE.optional(),
  name: z.string().min(1).max(40).optional(),
});

function consumerKind(role: ConnRole): ConsumerKind | null {
  return role === 'operator' ? null : role;
}

function rawToString(raw: RawData): string {
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  return Buffer.from(raw).toString('utf8'); // ArrayBuffer
}

function parseClientMessage(raw: RawData): ClientMessage | null {
  try {
    const parsed: unknown = JSON.parse(rawToString(raw));
    if (typeof parsed !== 'object' || parsed === null || !('t' in parsed)) return null;
    return parsed as ClientMessage;
  } catch {
    return null;
  }
}

export function registerLiveRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ── Operator (signed-in team) ───────────────────────────────────────────
  app.post('/api/live/start', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const state = await ctx.live.start(account.churchId);
    return reply.send({ state });
  });

  app.post('/api/live/stop', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const state = await ctx.live.stop(account.churchId);
    return reply.send({ state });
  });

  app.get('/api/live/state', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ state: ctx.live.snapshot(account.churchId) });
  });

  app.get('/api/live/operator-token', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const livekit = requireLiveKit(ctx.config.livekit);
    const minted = await mintToken(livekit, { churchId: account.churchId, identity: account.id, role: 'operator', name: account.displayName });
    return reply.send({ livekit: { url: minted.url, token: minted.token, room: minted.room }, identity: minted.identity });
  });

  // ── Listener (no account), by church slug ───────────────────────────────
  app.post('/api/churches/:slug/listen', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const church = ctx.churches.getBySlug(slug);
    if (!church) throw notFound('No church at this address.');
    const body = parseBody(listenBody, request.body);
    const livekit = requireLiveKit(ctx.config.livekit);
    const deviceCode = body.deviceCode ?? newDeviceCode();

    if (ctx.blockedDevices.isBlocked(church.id, deviceCode)) throw forbidden('This device has been blocked by the team.');
    const limit = ctx.churchSettings.get(church.id).listenerLimit;
    if (limit !== null && ctx.hub.countListeners(church.id) >= limit && body.deviceCode === undefined) {
      throw tooMany('This service is full. Please ask the team.');
    }
    ctx.deviceHistory.touch(church.id, deviceCode, { language: body.language, newService: body.deviceCode === undefined });

    const minted = await mintToken(livekit, { churchId: church.id, identity: deviceCode, role: 'listener' });
    return reply.send({
      church: { slug: church.slug, name: church.name },
      deviceCode,
      language: body.language,
      livekit: { url: minted.url, token: minted.token, room: minted.room, track: trackName(body.language) },
      realtimePath: `/api/live/ws?church=${encodeURIComponent(church.slug)}&role=listener&language=${encodeURIComponent(body.language)}&device=${encodeURIComponent(deviceCode)}`,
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

    // An operator connection must be a signed-in member of this church.
    if (query.role === 'operator') {
      const auth = currentAuth(ctx, request);
      if (auth?.account.churchId !== church.id) {
        socket.close(1008, 'not authorised');
        return;
      }
    }

    const conn: Conn = {
      id: newId('conn'),
      churchId: church.id,
      role: query.role,
      deviceCode: query.device ?? newDeviceCode(),
      language: query.language ?? null,
      name: query.name ?? null,
      connectedAtMs: Date.now(),
      diag: null,
      problem: false,
      send: (message) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      },
    };
    ctx.hub.add(conn);
    conn.send({ t: 'hello', deviceCode: conn.deviceCode, language: conn.language });
    conn.send({ t: 'state', service: ctx.live.snapshot(church.id) });

    const kind = consumerKind(conn.role);
    if (kind) {
      ctx.hub.broadcastListeners(church.id); // tell operators a device joined
      if (conn.language) {
        void ctx.live.addConsumer(church.id, conn.language, conn.id, kind).catch((err: unknown) => {
          ctx.log.warn('live addConsumer failed', { churchId: church.id, language: conn.language, error: String(err) });
        });
      }
    } else {
      // An operator wants the current roster right away.
      conn.send({ t: 'listeners', listeners: ctx.hub.listeners(church.id) });
    }

    socket.on('message', (raw: RawData) => {
      const message = parseClientMessage(raw);
      if (!message) return;
      switch (message.t) {
        case 'subscribe': {
          if (!kind) break;
          const next = message.language;
          if (next === conn.language) break;
          if (conn.language) ctx.live.removeConsumer(church.id, conn.language, conn.id);
          conn.language = next;
          void ctx.live.addConsumer(church.id, next, conn.id, kind).catch((err: unknown) => {
            ctx.log.warn('live resubscribe failed', { churchId: church.id, language: next, error: String(err) });
          });
          conn.send({ t: 'state', service: ctx.live.snapshot(church.id) });
          ctx.hub.broadcastListeners(church.id);
          break;
        }
        case 'diag':
        case 'problem':
          ctx.hub.recordDiag(church.id, conn.id, message.state, message.t === 'problem');
          ctx.hub.broadcastListeners(church.id);
          break;
        case 'played':
        case 'ping':
          break;
      }
    });

    socket.on('close', () => {
      ctx.hub.remove(church.id, conn.id);
      if (kind) {
        if (conn.language) ctx.live.removeConsumer(church.id, conn.language, conn.id);
        ctx.hub.broadcastListeners(church.id);
      }
    });
  });

  registerOperatorActions(app, ctx);
}

const REMOTE_COMMANDS = ['reconnect', 'test-tone', 'switch-text', 'change-language', 'low-bandwidth', 'reload'] as const;

/** Operator actions on the live service and on individual listeners (team only, over HTTP). */
function registerOperatorActions(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/live/listeners', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ listeners: ctx.hub.listeners(account.churchId), state: ctx.live.snapshot(account.churchId) });
  });

  app.get('/api/live/history', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ history: ctx.deviceHistory.list(account.churchId) });
  });

  app.get('/api/live/signals', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send({ signals: ctx.signals.list(account.churchId) });
  });

  // Fire a quick signal: each listener gets it in their own language, at once,
  // bypassing the engine. (Voicing the cue is a later addition; see the report.)
  app.post('/api/live/signals/:id', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const id = (request.params as { id: string }).id;
    const def = ctx.signals.get(account.churchId, id);
    if (!def) throw notFound('No such signal.');
    const leavesInMs = 6000;
    for (const lang of ctx.churchLanguages.list(account.churchId)) {
      ctx.hub.toLanguage(account.churchId, lang.code, { t: 'signal', id, text: signalText(def, lang.code), audioUrl: null, leavesInMs });
    }
    return reply.send({ ok: true });
  });

  app.post('/api/live/signals/:id/cancel', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const id = (request.params as { id: string }).id;
    ctx.hub.toChurch(account.churchId, { t: 'signal-cancel', id });
    return reply.send({ ok: true });
  });

  // A typed message to one listener. NOTE: on-the-spot translation into the
  // listener's language is not wired (no text translator); the text is delivered
  // as written. See docs/PROGRESS.md.
  app.post('/api/live/message', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const body = parseBody(z.object({ deviceCode: DEVICE_CODE, text: z.string().min(1).max(400) }), request.body);
    ctx.hub.toDevice(account.churchId, body.deviceCode, { t: 'message', text: body.text });
    return reply.send({ ok: true });
  });

  app.post('/api/live/command', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const body = parseBody(
      z.object({
        target: z.union([z.literal('all'), DEVICE_CODE]),
        command: z.enum(REMOTE_COMMANDS),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
      request.body,
    );
    const message: ServerMessage = { t: 'command', command: body.command, ...(body.data ? { data: body.data } : {}) };
    if (body.target === 'all') ctx.hub.toChurch(account.churchId, message);
    else ctx.hub.toDevice(account.churchId, body.target, message);
    return reply.send({ ok: true });
  });

  app.post('/api/live/listeners/:device/resolve', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const device = (request.params as { device: string }).device;
    ctx.hub.resolveProblem(account.churchId, device);
    ctx.hub.broadcastListeners(account.churchId);
    return reply.send({ ok: true });
  });

  app.post('/api/live/block', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const body = parseBody(z.object({ deviceCode: DEVICE_CODE, blocked: z.boolean() }), request.body);
    if (body.blocked) {
      ctx.blockedDevices.block(account.churchId, body.deviceCode);
      ctx.hub.toDevice(account.churchId, body.deviceCode, { t: 'command', command: 'reload' });
    } else {
      ctx.blockedDevices.unblock(account.churchId, body.deviceCode);
    }
    return reply.send({ ok: true, blocked: ctx.blockedDevices.list(account.churchId) });
  });
}
