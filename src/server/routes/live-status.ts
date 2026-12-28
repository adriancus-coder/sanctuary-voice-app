/**
 * LIVE-STATUS: what the operator's status card reads, and what the operator's
 * page reports about its own connection to LiveKit.
 *
 *   GET  /api/live/status  — every stream (state, reason, delay, last output),
 *                             the last 30 live events, the song on screen and
 *                             the demo's minutes. Owner and Operator; a guest
 *                             gets 403 `guest`.
 *   GET  /api/live/usage   — GEMINI-SAVE: engine-minutes today and this month,
 *                             their estimated cost and the owner's warning.
 *   POST /api/live/events  — the operator's browser reports its LiveKit
 *                             reconnects and a poor connection, so they are in
 *                             the server log and the timeline too.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { requireTeam } from '../auth/guard.ts';
import { parseBody } from '../validate.ts';
import { OPERATOR_EVENT_KINDS } from '../live/event-log.ts';

/** How many events the card shows. */
export const TIMELINE_EVENTS = 30;

const eventBody = z.object({
  kind: z.enum(OPERATOR_EVENT_KINDS),
  code: z.string().max(40).optional(),
  detail: z.string().max(160).optional(),
  ms: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
});

export function registerLiveStatusRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/live/status', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const churchId = account.churchId;
    const demo = ctx.demoMinutes.status(churchId);
    const online = ctx.bridge.isConnected(churchId);
    const spent = ctx.textQuota.spentUntil;
    return reply.send({
      nowMs: Date.now(),
      running: ctx.live.isRunning(churchId),
      streams: ctx.live.diagnostics(churchId),
      events: ctx.liveEvents.recent(churchId, TIMELINE_EVENTS),
      songs: {
        online,
        current: online ? (ctx.songs.status(churchId).current ?? null) : null,
        songOriginal: ctx.churchSettings.get(churchId).songOriginal,
        quotaSpentUntil: spent !== null ? new Date(spent).toISOString() : null,
      },
      demo: demo.demoUntil !== null ? demo : null,
      usage: ctx.engineUsage.view(churchId),
      // SILENCE-GENTLE: the mode, and whether the microphone is being sent right now.
      silence: { mode: ctx.churchSettings.get(churchId).silenceMode, open: ctx.live.silenceGateOpen(churchId) },
    });
  });

  app.get('/api/live/usage', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send(ctx.engineUsage.view(account.churchId));
  });

  app.post('/api/live/events', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(eventBody, request.body);
    ctx.liveEvents.record(account.churchId, { kind: body.kind, code: body.code ?? null, detail: body.detail ?? null, ms: body.ms ?? null });
    return reply.send({ ok: true });
  });
}
