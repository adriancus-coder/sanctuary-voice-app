/**
 * Operator actions on the live service and on individual listeners (team only,
 * over HTTP), plus the one public route they need: a listener's phone fetching
 * a prepared voice cue.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireOwner, requireTeam } from '../auth/guard.ts';
import { listenerLanguages } from './listener.ts';
import type { ServerMessage } from '../live/realtime.ts';
import { planDelayFix, type DelayFix } from '../live/delay.ts';
import { ROOM_COMMANDS, planRoomCommand } from '../live/room-command.ts';
import { PRESET_VOICES } from '../../lib/voices.ts';
import { TEAM_LOCALES } from '../../i18n/team-catalog.ts';

const DEVICE_CODE = z.string().regex(/^[0-9A-Za-z]{4,12}$/);
const LANGUAGE = z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i);
const SIGNAL_ID = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);

export const REMOTE_COMMANDS = ['reconnect', 'test-tone', 'switch-text', 'change-language', 'low-bandwidth', 'reload'] as const;
/** Messages the phone words itself, in its own language — they need no translator. */
export const MESSAGE_PRESETS = ['start-audio', 'volume', 'headphones'] as const;

const signalsBody = z.object({
  signals: z
    .array(
      z.object({
        id: SIGNAL_ID,
        translations: z.record(LANGUAGE, z.string().trim().min(1).max(60)).refine((t) => Object.keys(t).length > 0, 'A signal needs a text.'),
      }),
    )
    .min(1)
    .max(12),
});

const messageBody = z
  .object({
    deviceCode: DEVICE_CODE,
    text: z.string().trim().min(1).max(400).optional(),
    preset: z.enum(MESSAGE_PRESETS).optional(),
  })
  .refine((b) => (b.text === undefined) !== (b.preset === undefined), 'Send either a text or a built-in message.');

function parseDevice(params: unknown): string {
  const parsed = DEVICE_CODE.safeParse((params as { device?: unknown }).device);
  if (!parsed.success) throw notFound('No such device.');
  return parsed.data;
}

/** Cue fetches per minute from one address: a whole room behind one Wi-Fi, several cues. */
const CUE_RATE_PER_MINUTE = 6000;

export function registerOperatorRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/live/listeners', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send({ listeners: ctx.hub.listeners(account.churchId), state: ctx.live.snapshot(account.churchId) });
  });

  app.get('/api/live/history', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send({ history: ctx.deviceHistory.list(account.churchId) });
  });

  // ── Quick signals ───────────────────────────────────────────────────────
  const signalsView = (churchId: string) => ({
    signals: ctx.signalService.status(churchId),
    canTranslate: ctx.signalService.canTranslate,
    canVoice: ctx.signalService.canVoice,
  });

  app.get('/api/live/signals', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send(signalsView(account.churchId));
  });

  // The church's own list. Preparing it (translation + voice) runs in the background.
  app.put('/api/live/signals', (request, reply) => {
    const { account } = requireOwner(ctx, request);
    const body = parseBody(signalsBody, request.body);
    const ids = new Set(body.signals.map((s) => s.id));
    if (ids.size !== body.signals.length) throw badRequest('Two signals have the same id.');
    ctx.signals.set(
      account.churchId,
      body.signals.map((s) => ({ id: s.id, translations: Object.fromEntries(Object.entries(s.translations).map(([k, v]) => [k.toLowerCase(), v])) })),
    );
    void ctx.signalService.prepare(account.churchId).catch(() => undefined);
    return reply.send(signalsView(account.churchId));
  });

  // Prepare now and wait: the operator pressed "prepare" and wants to see the result.
  app.post('/api/live/signals/prepare', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    await ctx.signalService.prepare(account.churchId);
    return reply.send(signalsView(account.churchId));
  });

  // Fire a quick signal: each listener gets it in their own language, at once,
  // bypassing the engine.
  app.post('/api/live/signals/:id', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const id = (request.params as { id: string }).id;
    if (!ctx.signalService.fire(account.churchId, id)) throw notFound('No such signal.');
    return reply.send({ ok: true, id });
  });

  app.post('/api/live/signals/:id/cancel', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const id = (request.params as { id: string }).id;
    ctx.signalService.cancel(account.churchId, id);
    return reply.send({ ok: true });
  });

  // "Alt mesaj": typed text to everyone, translated on the spot.
  app.post('/api/live/broadcast', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ text: z.string().trim().min(1).max(200) }), request.body);
    const sent = await ctx.signalService.broadcast(account.churchId, body.text);
    return reply.send({ ok: true, ...sent });
  });

  // A message to one listener's screen, in their language: either a built-in one
  // (worded by the phone from its own strings) or typed text translated on the spot.
  app.post('/api/live/message', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(messageBody, request.body);
    const target = ctx.hub.listeners(account.churchId).filter((l) => l.deviceCode === body.deviceCode);
    if (target.length === 0) throw notFound('That device is not connected.');
    if (body.preset !== undefined) {
      ctx.hub.toDevice(account.churchId, body.deviceCode, { t: 'message', text: null, preset: body.preset });
      return reply.send({ ok: true });
    }
    const text = body.text ?? '';
    const languages = [...new Set(target.map((l) => l.language).filter((l): l is string => l !== null))];
    const texts = await ctx.signalService.translateFor(account.churchId, text, languages);
    for (const conn of target) {
      const translated = conn.language !== null ? texts[conn.language] : undefined;
      if (translated !== undefined) ctx.hub.toConn(account.churchId, conn.connId, { t: 'message', text: translated, preset: null });
    }
    // Part of the phone's conversation with the team, as the team wrote it.
    ctx.help.addTeamMessage(account.churchId, body.deviceCode, text);
    return reply.send({ ok: true, texts });
  });

  // ── Remote actions ──────────────────────────────────────────────────────
  app.post('/api/live/command', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(
      z.object({
        target: z.union([z.literal('all'), DEVICE_CODE]),
        command: z.enum(REMOTE_COMMANDS),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
      request.body,
    );
    if (body.command === 'change-language') {
      const language = body.data?.['language'];
      const offered = ctx.churchLanguages.list(account.churchId).map((l) => l.code);
      if (typeof language !== 'string' || !offered.includes(language)) throw badRequest('Choose one of the event languages.');
    }
    const message: ServerMessage = { t: 'command', command: body.command, ...(body.data ? { data: body.data } : {}) };
    if (body.target === 'all') ctx.hub.toChurch(account.churchId, message);
    else ctx.hub.toDevice(account.churchId, body.target, message);
    return reply.send({ ok: true });
  });

  // "Reîncarcă la toți" / "Reconectează pe toți cu sunet": one tap for the whole
  // room. Each phone is told how long to wait first (see planRoomCommand), and
  // the team is told how many phones were reached.
  app.post('/api/live/command-all', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ command: z.enum(ROOM_COMMANDS) }), request.body);
    const plan = planRoomCommand(ctx.hub.listeners(account.churchId), body.command);
    let sent = 0;
    const reached = new Set<string>();
    for (const s of plan.sends) {
      if (ctx.hub.toConn(account.churchId, s.connId, { t: 'command', command: body.command, data: { delayMs: s.delayMs } })) {
        sent++;
        reached.add(s.deviceCode);
      }
    }
    request.log.info({ churchId: account.churchId, command: body.command, devices: reached.size, conns: sent, spreadMs: plan.spreadMs }, 'command-all');
    return reply.send({ ok: true, command: body.command, devices: reached.size, spreadMs: plan.spreadMs });
  });

  // "Repară întârzierea": one tap from the team, for a language or for one
  // listener. The server looks at which part of the delay is long and applies
  // its remedy (see planDelayFix), then says what it did.
  app.post('/api/live/fix-delay', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(
      z
        .object({ language: LANGUAGE.optional(), deviceCode: DEVICE_CODE.optional(), connId: z.string().min(1).max(64).optional() })
        .refine((b) => b.language !== undefined || b.deviceCode !== undefined, 'Name a language or a device.'),
      request.body,
    );
    // One phone can have two tabs open in different languages: the row the team
    // tapped names its connection, so its own language and delivery are used.
    const conns = body.deviceCode !== undefined ? ctx.hub.listeners(account.churchId).filter((l) => l.deviceCode === body.deviceCode) : [];
    // A named tab that has since left is not swapped for another tab of the same phone.
    const listener = body.connId !== undefined ? (conns.find((l) => l.connId === body.connId) ?? null) : (conns[0] ?? null);
    if (body.deviceCode !== undefined && listener === null) throw notFound('That device is not connected.');
    const language = body.language ?? listener?.language ?? null;
    if (language === null) throw badRequest('That listener has not chosen a language yet.');
    const timing = ctx.live.snapshot(account.churchId).languages.find((l) => l.language === language);
    if (timing === undefined && listener === null) throw badRequest('That language is not being translated right now.');
    const done: DelayFix[] = [];
    const failed: DelayFix[] = [];
    const planned = planDelayFix({
      // Closed because nobody speaks is not down: it opens by itself at the next word.
      engineDown: timing !== undefined && !timing.active && !ctx.live.snapshot(account.churchId).waitingForVoice,
      queuedMs: timing?.lagMs ?? null,
      engineMs: timing?.latencyMs ?? null,
      deliveryMs: listener?.delivery?.totalMs ?? null,
      hasDevice: listener !== null,
    });
    for (const fix of planned) {
      if (fix === 'jump' && ctx.live.jumpToLive(account.churchId, language) !== null) done.push('jump');
      // A failed restart is reported, not hidden: the language may now be without translation.
      if (fix === 'restart') (await ctx.live.restartLanguage(account.churchId, language) ? done : failed).push('restart');
      // The phone may have left during a restart: then nothing was sent, and it is not reported as done.
      if (fix === 'reconnect' && listener !== null) (ctx.hub.toConn(account.churchId, listener.connId, { t: 'command', command: 'reconnect' }) ? done : failed).push('reconnect');
    }
    request.log.info({ churchId: account.churchId, language, device: listener?.deviceCode ?? null, planned, done, failed }, 'fix-delay');
    return reply.send({ ok: failed.length === 0, language, done, failed });
  });

  // The voice a language's translation is spoken in (null = the speaker's own), kept
  // for the church. A running session is replaced by one in the new voice at once.
  app.put('/api/live/voice', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ language: LANGUAGE, voice: z.enum(PRESET_VOICES as [string, ...string[]]).nullable() }), request.body);
    if (!ctx.churchLanguages.setVoice(account.churchId, body.language.toLowerCase(), body.voice)) throw badRequest('Choose one of the event languages.');
    // Every open team page shows the new choice.
    ctx.hub.toChurch(account.churchId, { t: 'languages', languages: listenerLanguages(ctx, account.churchId) });
    await ctx.live.applyVoice(account.churchId, body.language.toLowerCase());
    return reply.send({ ok: true, language: body.language.toLowerCase(), voice: body.voice });
  });

  // GEMINI-SAVE: "Repornește" after Google's credit was topped up. The only thing that
  // makes the server try Google again; `ok: false` when Google still refuses.
  app.post('/api/live/restart-engine', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    if (!ctx.live.isRunning(account.churchId)) throw badRequest('The translation is not running.');
    const ok = await ctx.live.resume(account.churchId);
    request.log.info({ churchId: account.churchId, ok }, 'restart-engine');
    return reply.send({ ok, state: ctx.live.snapshot(account.churchId) });
  });

  app.post('/api/live/listeners/:device/resolve', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const device = parseDevice(request.params);
    ctx.hub.resolveProblem(account.churchId, device);
    ctx.help.resolve(account.churchId, device);
    ctx.hub.broadcastListeners(account.churchId);
    return reply.send({ ok: true });
  });

  // Everything about one listener: who it is now, its delay over this service
  // (translation shared by its language, delivery its own), and its past visits.
  app.get('/api/live/listeners/:device', async (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const device = parseDevice(request.params);
    // The language the team member reads in: the listener's messages come translated into it.
    const lang = z.enum(TEAM_LOCALES).catch('en').parse((request.query as { lang?: unknown }).lang);
    const help = await ctx.help.view(account.churchId, device, lang, ctx.translator);
    const listener = ctx.hub.listeners(account.churchId).find((l) => l.deviceCode === device) ?? null;
    const timing = listener ? ctx.live.snapshot(account.churchId).languages.find((l) => l.language === listener.language) : undefined;
    return reply.send({
      listener,
      translation: timing ? { latencyMs: timing.latencyMs, queuedMs: timing.lagMs } : null,
      series: ctx.delays.series(account.churchId, device),
      history: ctx.deviceHistory.get(account.churchId, device) ?? null,
      visits: ctx.diagnostics.list(account.churchId, device),
      blocked: ctx.blockedDevices.isBlocked(account.churchId, device),
      help,
    });
  });

  // The team's own label for a phone ("Maria, rândul 3"); kept with the device's history.
  app.put('/api/live/listeners/:device/name', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const device = parseDevice(request.params);
    const body = parseBody(z.object({ name: z.string().trim().max(40).nullable() }), request.body);
    const name = body.name !== null && body.name.length > 0 ? body.name : null;
    ctx.deviceHistory.setName(account.churchId, device, name);
    ctx.hub.setName(account.churchId, device, name);
    ctx.hub.broadcastListeners(account.churchId);
    return reply.send({ ok: true, name });
  });

  app.get('/api/live/blocked', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    return reply.send({ blocked: ctx.blockedDevices.list(account.churchId) });
  });

  app.post('/api/live/block', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(z.object({ deviceCode: DEVICE_CODE, blocked: z.boolean() }), request.body);
    if (body.blocked) {
      ctx.blockedDevices.block(account.churchId, body.deviceCode);
      ctx.hub.toDevice(account.churchId, body.deviceCode, { t: 'command', command: 'reload' });
    } else {
      ctx.blockedDevices.unblock(account.churchId, body.deviceCode);
    }
    return reply.send({ ok: true, blocked: ctx.blockedDevices.list(account.churchId) });
  });

  // ── Public: a prepared voice cue, fetched by a listener's phone ─────────
  // Every phone in the room fetches the cue at the same moment, and on the
  // church's Wi-Fi they all share one address, so the limit is set for a full
  // room, not for one phone.
  app.get('/api/churches/:slug/cues/:signal/:lang', { config: { rateLimit: { max: CUE_RATE_PER_MINUTE, timeWindow: '1 minute' } } }, (request, reply) => {
    const params = request.params as { slug: string; signal: string; lang: string };
    const church = ctx.churches.getBySlug(params.slug);
    const wav = church ? ctx.signalCues.wav(church.id, params.signal, params.lang) : undefined;
    if (!wav) throw notFound('No such cue.');
    // The address carries a version of the text, so the file never changes under it.
    void reply.header('cache-control', 'public, max-age=31536000, immutable');
    return reply.type('audio/wav').send(wav);
  });

  // ── Public: the spoken form of a typed message ("Alt mesaj"), for a few minutes ─
  app.get('/api/churches/:slug/said/:id/:lang', { config: { rateLimit: { max: CUE_RATE_PER_MINUTE, timeWindow: '1 minute' } } }, (request, reply) => {
    const params = request.params as { slug: string; id: string; lang: string };
    const church = ctx.churches.getBySlug(params.slug);
    const wav = church ? ctx.signalService.typedCues.get(church.id, params.id, params.lang) : undefined;
    if (!wav) throw notFound('No such message.');
    void reply.header('cache-control', 'private, max-age=300');
    return reply.type('audio/wav').send(wav);
  });
}
