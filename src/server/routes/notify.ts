/**
 * NEXT-START-NOTICE, public (listeners have no account): a phone asks to be told
 * when this church's translation starts, or takes that back.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { AppError, notFound } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { isValidLanguage } from '../churches/language-code.ts';

/** A whole congregation may share one address (the church's Wi-Fi). */
const LIMIT = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
const ENDPOINT = z.string().min(1).max(1000);
const subscribeSchema = z.object({
  endpoint: ENDPOINT,
  keys: z.object({ p256dh: z.string().max(120), auth: z.string().max(40) }),
  language: z.string().max(12).refine(isValidLanguage),
  deviceCode: z.string().max(12).nullable(),
});

export function registerNotifyRoutes(app: FastifyInstance, ctx: AppContext): void {
  const churchOf = (params: unknown): string => {
    const church = ctx.churches.getBySlug((params as { slug: string }).slug);
    if (!church) throw notFound('No church at this address.');
    return church.id;
  };

  app.post('/api/churches/:slug/notify', LIMIT, (request, reply) => {
    const churchId = churchOf(request.params);
    if (!ctx.startNotice.subscribe(churchId, parseBody(subscribeSchema, request.body))) throw new AppError(400, 'invalid_subscription', 'This phone cannot be notified.');
    return reply.send({ ok: true });
  });

  app.post('/api/churches/:slug/notify/off', LIMIT, (request, reply) => {
    ctx.startNotice.unsubscribe(churchOf(request.params), parseBody(z.object({ endpoint: ENDPOINT }), request.body).endpoint);
    return reply.send({ ok: true });
  });
}
