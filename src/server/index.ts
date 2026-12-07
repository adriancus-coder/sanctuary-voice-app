/**
 * Process entrypoint. Loads configuration, opens the database (running
 * migrations), builds the app and listens. Shuts down cleanly on SIGINT/SIGTERM
 * so Render can restart or redeploy without dropping the WAL mid-write.
 */
import { loadConfig } from './config.ts';
import { openDatabase } from './db/db.ts';
import { createLogger } from './logger.ts';
import { createContext } from './context.ts';
import { buildApp } from './app.ts';
import { APP_VERSION } from './version.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger({ level: config.logLevel === 'silent' ? 'silent' : config.logLevel });

  const db = openDatabase(config.databasePath, {
    onMigrated: (r) => {
      if (r.applied.length > 0) log.info('database migrated', { from: r.from, to: r.to, applied: r.applied });
    },
  });

  const ctx = createContext({ config, db, log });
  const app = await buildApp(ctx);

  await app.listen({ host: config.host, port: config.port });
  log.info('sanctuary-voice up', {
    version: APP_VERSION,
    env: config.nodeEnv,
    url: config.publicBaseUrl,
    features: config.features,
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutting down', { signal });
    void app
      .close()
      .then(() => {
        db.close();
        process.exit(0);
      })
      .catch((err: unknown) => {
        log.error('error during shutdown', { err: String(err) });
        process.exit(1);
      });
  };
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

main().catch((err: unknown) => {
  // Startup failed before the logger/app existed in a usable form.
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
