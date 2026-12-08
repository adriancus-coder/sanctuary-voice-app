import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../config.ts';
import { openDatabase } from '../db/db.ts';
import { createLogger } from '../logger.ts';
import { createContext } from '../context.ts';

const base = { DATABASE_PATH: ':memory:', COOKIE_SECRET: 'a-cookie-secret-0123456789', LOG_LEVEL: 'silent' };
const mailerOf = (env: Record<string, string>) =>
  createContext({ config: loadConfig({ ...base, ...env }), db: openDatabase(':memory:'), log: createLogger({ level: 'silent' }) }).mailer;

describe('which mailer the server uses', () => {
  it('keeps email in memory in development', async () => {
    const mailer = mailerOf({ NODE_ENV: 'development' });
    assert.equal(mailer.kind, 'memory');
    await mailer.send({ to: 'ana@example.org', subject: 's', text: 't', html: '<p>t</p>' });
  });

  it('fails the send in production when no email key is set, so nothing is reported as sent', async () => {
    const mailer = mailerOf({ NODE_ENV: 'production' });
    assert.equal(mailer.kind, 'none');
    await assert.rejects(mailer.send({ to: 'ana@example.org', subject: 's', text: 't', html: '<p>t</p>' }), /RESEND_API_KEY/);
  });

  it('uses Resend when the key is set', () => {
    assert.equal(mailerOf({ NODE_ENV: 'production', RESEND_API_KEY: 're_test' }).kind, 'resend');
  });
});
