/**
 * The application context: the long-lived objects every request handler needs.
 * It is built once at startup and handed to `buildApp`. Later stages add stores
 * (accounts, sessions, live services) to this object; routes read them from it
 * rather than reaching for module-level singletons, which keeps the whole app
 * constructible in a test with an in-memory database.
 */
import type { Config } from './config.ts';
import type { DB } from './db/db.ts';
import type { Logger } from './logger.ts';
import { ChurchStore } from './churches/churches.ts';

export interface AppContext {
  readonly config: Config;
  readonly db: DB;
  readonly log: Logger;
  readonly churches: ChurchStore;
}

export function createContext(input: { config: Config; db: DB; log: Logger }): AppContext {
  return {
    config: input.config,
    db: input.db,
    log: input.log,
    churches: new ChurchStore(input.db),
  };
}
