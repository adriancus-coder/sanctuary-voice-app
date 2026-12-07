/**
 * Helpers for tests: a fully wired application context backed by an in-memory
 * database, and a built app ready for `app.inject`. Kept out of `*.test.ts` so
 * several test files can share it.
 */
import { loadConfig, type Config } from './config.ts';
import { openDatabase } from './db/db.ts';
import { createLogger } from './logger.ts';
import { createContext, type AppContext } from './context.ts';
import { buildApp } from './app.ts';
import type { FastifyInstance } from 'fastify';

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    COOKIE_SECRET: 'test-cookie-secret-0123456789',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

export function freshContext(overrides: Record<string, string> = {}): AppContext {
  const config = testConfig(overrides);
  const db = openDatabase(':memory:');
  const log = createLogger({ level: 'silent' });
  return createContext({ config, db, log });
}

export async function freshApp(overrides: Record<string, string> = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const ctx = freshContext(overrides);
  const app = await buildApp(ctx);
  await app.ready();
  return { app, ctx };
}
