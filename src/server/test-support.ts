/**
 * Helpers for tests: a fully wired application context backed by an in-memory
 * database, with an in-memory mailer and a fake WebAuthn verifier so the full
 * auth plumbing can be exercised without a real authenticator or SMTP. Kept out
 * of `*.test.ts` so several test files share it.
 */
import type { FastifyInstance } from 'fastify';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { loadConfig, type Config } from './config.ts';
import { openDatabase } from './db/db.ts';
import { createLogger } from './logger.ts';
import { issueListenerTicket } from './live/ticket.ts';
import { createContext, type AppContext, type ContextOverrides } from './context.ts';
import { buildApp } from './app.ts';
import { MemoryMailer } from './mail/mailer.ts';
import type { VerifiedRegistration, WebAuthnService } from './auth/webauthn.ts';

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    COOKIE_SECRET: 'test-cookie-secret-0123456789',
    PUBLIC_BASE_URL: 'https://next.sanctuaryvoice.com',
    LOG_LEVEL: 'silent',
    // Dummy LiveKit credentials: enough to mint and sign tokens in tests; no real
    // room is contacted (the live tests inject an in-memory transport).
    LIVEKIT_URL: 'wss://test.livekit.cloud',
    LIVEKIT_API_KEY: 'test-livekit-key',
    LIVEKIT_API_SECRET: 'test-livekit-secret-0123456789',
    ...overrides,
  });
}

/** Live-path seams a test can inject: a mock engine, an in-memory transport, a manual pump. */
export type LiveOverrides = Pick<ContextOverrides, 'engineFactory' | 'transportFactory' | 'pumpScheduler' | 'translator' | 'voice' | 'lingerMs' | 'songResumeAfterMs' | 'helpTriage' | 'demoNow' | 'startNotice'>;

/**
 * A fake WebAuthn verifier: it accepts whatever response the client sends and
 * echoes a credential id from it, so registration/authentication flows can be
 * driven end to end in a test. The real cryptographic verification lives in the
 * library and is not what these tests cover.
 */
export class FakeWebAuthn implements WebAuthnService {
  readonly rpId = 'sanctuaryvoice.com';
  readonly origins = ['https://next.sanctuaryvoice.com'];
  registrationOptions(): Promise<PublicKeyCredentialCreationOptionsJSON> {
    return Promise.resolve({ challenge: 'reg-challenge', rp: { name: 'test', id: this.rpId }, user: { id: 'x', name: 'x', displayName: 'x' }, pubKeyCredParams: [] } as unknown as PublicKeyCredentialCreationOptionsJSON);
  }
  verifyRegistration(input: { response: RegistrationResponseJSON }): Promise<VerifiedRegistration | null> {
    const id = input.response.id || 'cred-default';
    return Promise.resolve({ credentialId: id, publicKey: new Uint8Array([1, 2, 3, 4]), counter: 0, transports: ['internal'], deviceType: 'singleDevice', backedUp: false });
  }
  authenticationOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
    return Promise.resolve({ challenge: 'auth-challenge', rpId: this.rpId } as unknown as PublicKeyCredentialRequestOptionsJSON);
  }
  verifyAuthentication(input: { response: AuthenticationResponseJSON; credential: { counter: number } }): Promise<{ newCounter: number } | null> {
    return Promise.resolve({ newCounter: input.credential.counter + 1 });
  }
}

export interface TestApp {
  readonly app: FastifyInstance;
  readonly ctx: AppContext;
  readonly mailer: MemoryMailer;
  readonly webauthn: FakeWebAuthn;
}

export async function freshApp(overrides: Record<string, string> = {}, live: LiveOverrides = {}): Promise<TestApp> {
  const config = testConfig(overrides);
  const db = openDatabase(':memory:');
  const log = createLogger({ level: 'silent' });
  const mailer = new MemoryMailer();
  const webauthn = new FakeWebAuthn();
  const ctx = createContext({ config, db, log }, { mailer, webauthn, lingerMs: 0, ...live });
  const app = await buildApp(ctx);
  await app.ready();
  return { app, ctx, mailer, webauthn };
}

export function freshContext(overrides: Record<string, string> = {}, live: LiveOverrides = {}): AppContext {
  const config = testConfig(overrides);
  const db = openDatabase(':memory:');
  const log = createLogger({ level: 'silent' });
  return createContext({ config, db, log }, { mailer: new MemoryMailer(), webauthn: new FakeWebAuthn(), lingerMs: 0, ...live });
}

/** The `&ticket=…` a listener gets from `POST /listen`, for tests that open the realtime channel directly. */
export function listenerTicketParam(ctx: AppContext, slug: string, device: string): string {
  const church = ctx.churches.getBySlug(slug);
  if (!church) throw new Error(`no church ${slug}`);
  return `&ticket=${encodeURIComponent(issueListenerTicket(ctx.config.cookieSecret, church.id, device))}`;
}
