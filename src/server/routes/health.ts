/** Liveness/readiness endpoint. Confirms the process is up and the database answers. */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { APP_VERSION } from '../version.ts';

export function registerHealthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/health', async (_request, reply) => {
    let dbOk = false;
    try {
      const row = ctx.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      dbOk = row?.ok === 1;
    } catch (err) {
      ctx.log.error('health: database check failed', { err: String(err) });
    }
    const body = {
      status: dbOk ? 'ok' : 'degraded',
      version: APP_VERSION,
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      db: dbOk ? 'ok' : 'error',
      features: ctx.config.features,
    };
    return reply.status(dbOk ? 200 : 503).send(body);
  });
}
