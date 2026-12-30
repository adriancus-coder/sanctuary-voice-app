/**
 * Builds the Fastify application: plugins, the error handler, and the routes.
 * `buildApp` is pure with respect to its context — given an in-memory database
 * it returns an app a test can drive with `app.inject(...)` and never listens on
 * a socket. The process entrypoint (index.ts) is the only place that binds a port.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { AppContext } from './context.ts';
import { registerErrorHandler, notFound } from './errors.ts';
import { churchPage } from './routes/church-shell.ts';
import { pruneListenerData } from './live/operator-store.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerTeamRoutes } from './routes/team.ts';
import { registerGlossaryRoutes } from './routes/glossary.ts';
import { registerLiveRoutes } from './routes/live.ts';
import { registerLiveStatusRoutes } from './routes/live-status.ts';
import { registerOperatorRoutes } from './routes/operator.ts';
import { registerListenerRoutes } from './routes/listener.ts';
import { registerNotifyRoutes } from './routes/notify.ts';
import { registerBridgeRoutes } from './routes/bridge.ts';
import { registerLineOutRoutes } from './routes/lineout.ts';
import { registerFrontRoutes } from './routes/front.ts';
import { registerTeamHost } from './routes/team-host.ts';
import { registerAccountSignInRoutes } from './routes/account-sign-in.ts';
import { registerWorshipPanelRoutes } from './routes/worship-panel.ts';
import { AccountRefresher } from './auth/account-refresh.ts';

/** The built client, served in production; absent in tests and before the first build. */
const CLIENT_DIST = join(import.meta.dirname, '../../client/dist');

/**
 * What a request log line says about the address: the path only, with anything
 * that works as a key replaced. Query strings carry invitation, reset and
 * line-out keys, and some paths carry a token; none of that belongs in a log.
 */
export function loggedUrl(url: string): string {
  const path = url.split('?', 1)[0] ?? '';
  return path.replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, '/:key');
}

/**
 * Basic security headers on every response. HSTS only in production (behind
 * Render's HTTPS); `frame-ancestors 'self'` stops other sites framing the app.
 */
function registerSecurityHeaders(app: FastifyInstance, options: { hsts: boolean }): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    void reply.header('Content-Security-Policy', "frame-ancestors 'self'");
    if (options.hsts) void reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    return payload;
  });
}

export interface BuildOptions {
  /** The front page's template; by default the built one, in production. A test passes its own. */
  frontTemplate?: string;
  /** The app's shell for the installed app at `/`; by default the built one. A test passes its own. */
  shell?: string;
}

export async function buildApp(ctx: AppContext, options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      ctx.config.logLevel === 'silent'
        ? false
        : {
            level: ctx.config.logLevel,
            // No address of the person and no keys: listeners have no account,
            // and their IP address is not something the service keeps.
            serializers: { req: (request: { method: string; url: string }) => ({ method: request.method, url: loggedUrl(request.url) }) },
          },
    trustProxy: true, // behind Render's proxy; needed for correct client IP in rate limiting
    bodyLimit: 1_000_000,
  });

  await app.register(cookie, { secret: ctx.config.cookieSecret });
  await app.register(rateLimit, {
    global: false, // opt in per route; the live realtime channel is not rate limited
    max: 100,
    timeWindow: '1 minute',
  });
  // A realtime message is a few hundred bytes; `ws` would otherwise buffer up to 100 MiB before protocol.ts sees it.
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });
  registerSecurityHeaders(app, { hsts: ctx.config.isProduction });

  // The built client is served only in production; in development Vite serves it
  // (and proxies the API), and tests drive the API directly.
  const serveClient = ctx.config.isProduction && existsSync(join(CLIENT_DIST, 'index.html'));
  if (serveClient) {
    // The build keeps its source maps (sourcemap: 'hidden') for debugging, but they are never served.
    app.addHook('onRequest', (request, _reply, done) => {
      done(request.url.split('?', 1)[0]?.endsWith('.map') === true ? notFound() : undefined);
    });
    await app.register(fastifyStatic, { root: CLIENT_DIST, prefix: '/' });
  }
  // `/` is the front page; every other address of a page is the app's shell (the not-found handler below).
  const shell = options.shell ?? (serveClient ? readFileSync(join(CLIENT_DIST, 'index.html'), 'utf8') : undefined);
  // The team app on its own host (TEAM_ORIGIN), and /team moving there; nothing when it is not set.
  registerTeamHost(app, ctx, shell !== undefined ? { shell } : {});
  const frontFile = join(CLIENT_DIST, 'front.html');
  const frontTemplate = options.frontTemplate ?? (serveClient && existsSync(frontFile) ? readFileSync(frontFile, 'utf8') : undefined);
  if (frontTemplate !== undefined) {
    registerFrontRoutes(app, ctx, { template: frontTemplate, ...(shell !== undefined ? { shell } : {}) });
  }

  registerErrorHandler(app, {
    ...(serveClient ? { spaIndexFile: 'index.html' } : {}),
    ...(shell !== undefined ? { page: (url: string) => churchPage(ctx, shell, url) } : {}),
  });
  registerHealthRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerAccountSignInRoutes(app, ctx);
  registerTeamRoutes(app, ctx);
  registerGlossaryRoutes(app, ctx);
  registerLiveRoutes(app, ctx);
  registerLiveStatusRoutes(app, ctx);
  registerOperatorRoutes(app, ctx);
  registerListenerRoutes(app, ctx);
  registerNotifyRoutes(app, ctx);
  registerBridgeRoutes(app, ctx);
  registerWorshipPanelRoutes(app, ctx);
  registerLineOutRoutes(app, ctx);

  // The worship app's server connects with Socket.IO on this same HTTP server.
  // Every websocket upgrade passes through Fastify's router (our own websocket
  // routes live there), so the `/socket.io/` upgrades are taken out here, before
  // any route runs, and handed to Socket.IO.
  ctx.bridge.open();
  app.addHook('onRequest', async (request, reply) => {
    const raw = request.raw;
    if (raw.headers.upgrade?.toLowerCase() !== 'websocket' || raw.url?.startsWith('/socket.io/') !== true) return undefined;
    reply.hijack();
    ctx.bridge.handleUpgrade(raw, raw.socket);
    return reply;
  });

  // Listener diagnostics are kept 30 days: delete older ones at startup and daily.
  const prune = (): void => {
    try {
      ctx.bridgeStore.prune();
      const removed = pruneListenerData({ diagnostics: ctx.diagnostics, deviceHistory: ctx.deviceHistory });
      if (removed.diagnostics + removed.devices > 0) ctx.log.info('pruned listener diagnostics', removed);
    } catch (err) {
      ctx.log.warn('pruning listener diagnostics failed', { error: String(err) });
    }
  };
  prune();
  const pruneTimer = setInterval(prune, 24 * 60 * 60 * 1000);
  pruneTimer.unref();

  // Sessions started through the church account re-read their access in the background.
  const stopRefresh = ctx.accountSignIn !== null ? new AccountRefresher(ctx, ctx.accountSignIn).start() : (): void => undefined;
  // DEMO-CHURCH: live minutes of demo churches are counted and their daily limit kept.
  const stopDemoMinutes = ctx.demoMinutes.start();
  // GEMINI-SAVE: the engine-minutes used are written every few seconds.
  const stopEngineUsage = ctx.engineUsage.start();
  // LIVE-STATUS: live events older than 7 days go, every hour.
  const stopEventSweep = ctx.liveEvents.start();

  // Stop every running live service when the app closes, so engine and LiveKit
  // connections are not left open on shutdown.
  app.addHook('onClose', async () => {
    clearInterval(pruneTimer);
    stopRefresh();
    stopDemoMinutes();
    stopEventSweep();
    await ctx.bridge.close();
    ctx.songPause.close();
    await ctx.live.stopAll();
    stopEngineUsage();
  });

  return app;
}
