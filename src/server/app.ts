/**
 * Builds the Fastify application: plugins, the error handler, and the routes.
 * `buildApp` is pure with respect to its context — given an in-memory database
 * it returns an app a test can drive with `app.inject(...)` and never listens on
 * a socket. The process entrypoint (index.ts) is the only place that binds a port.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import type { AppContext } from './context.ts';
import { registerErrorHandler } from './errors.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerTeamRoutes } from './routes/team.ts';
import { registerLiveRoutes } from './routes/live.ts';

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    logger: ctx.config.logLevel === 'silent' ? false : { level: ctx.config.logLevel },
    trustProxy: true, // behind Render's proxy; needed for correct client IP in rate limiting
    bodyLimit: 1_000_000,
  });

  await app.register(cookie, { secret: ctx.config.cookieSecret });
  await app.register(rateLimit, {
    global: false, // opt in per route; the live realtime channel is not rate limited
    max: 100,
    timeWindow: '1 minute',
  });
  await app.register(websocket);

  registerErrorHandler(app);
  registerHealthRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerTeamRoutes(app, ctx);
  registerLiveRoutes(app, ctx);

  // Stop every running live service when the app closes, so engine and LiveKit
  // connections are not left open on shutdown.
  app.addHook('onClose', async () => {
    await ctx.live.stopAll();
  });

  return app;
}
