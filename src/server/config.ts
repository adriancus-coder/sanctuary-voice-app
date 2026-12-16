/**
 * Application configuration, read from the process environment only and
 * validated once at startup. Secrets are never read from files or hard-coded.
 *
 * `loadConfig` is a pure function of its `env` argument so it can be unit
 * tested; the running server builds a frozen singleton from `process.env`.
 *
 * Several integrations (LiveKit, the translation engine, email) are optional at
 * this layer: the server must boot without them so the foundation and the team
 * screens work in development. Each one is surfaced as a `features` flag, and
 * the feature that needs it fails loudly — never silently — when it is missing.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

export type NodeEnv = 'development' | 'test' | 'production';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8080),

  /** Absolute or relative path to the SQLite file; ':memory:' for an ephemeral DB. */
  DATABASE_PATH: z.string().min(1).default('./data/sanctuary.db'),

  /**
   * Public origin the service is reached at, e.g. https://next.sanctuaryvoice.com.
   * Used to build listener links and QR codes and as the WebAuthn origin. In
   * development it defaults to http://localhost:<PORT>.
   */
  PUBLIC_BASE_URL: z.url().optional(),

  /**
   * Where the team app lives at the root, e.g. https://app.sanctuaryvoice.com.
   * When set, a request on that host gets the team app without the /team
   * prefix, every /team address on the other hosts moves there (301), and
   * every link and email to the team names it. Unset, the team app stays at
   * <PUBLIC_BASE_URL>/team.
   */
  TEAM_ORIGIN: z.url().optional(),

  /**
   * WebAuthn Relying Party ID. Fixed to the registrable domain so passkeys made
   * on a test subdomain keep working in production (see Stage 2).
   */
  RP_ID: z.string().min(1).default('sanctuaryvoice.com'),

  /** Secret used to sign cookies. A random one is generated in dev/test if unset. */
  COOKIE_SECRET: z.string().min(16).optional(),

  LIVEKIT_URL: z.string().min(1).optional(),
  LIVEKIT_API_KEY: z.string().min(1).optional(),
  LIVEKIT_API_SECRET: z.string().min(1).optional(),

  /** The engine SDK reads GEMINI_API_KEY or GOOGLE_API_KEY (the latter wins). */
  GEMINI_API_KEY: z.string().min(1).optional(),
  GOOGLE_API_KEY: z.string().min(1).optional(),

  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(1).default('Sanctuary Voice <no-reply@sanctuaryvoice.com>'),
  /**
   * Where a church writes to ask for Sanctuary Voice. Shown on the front page
   * ("bring it to your church"); without it that card offers the team sign-in.
   */
  CONTACT_EMAIL: z.email().optional(),

  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  /** Most translation streams (language, or language + voice) one church may run at once. */
  LIVE_MAX_SESSIONS: z.coerce.number().int().min(1).max(64).default(16),
  /**
   * The silence filter (audit H11, src/server/live/silence.ts): a translation
   * that starts after the microphone stayed under LIVE_SILENCE_THRESHOLD_DB
   * (dBFS RMS) for LIVE_SILENCE_HOLD_MS is dropped. 0 ms turns it off.
   */
  LIVE_SILENCE_THRESHOLD_DB: z.coerce.number().min(-90).max(-20).default(-50),
  LIVE_SILENCE_HOLD_MS: z.coerce.number().int().min(0).max(600_000).default(15_000),

  /**
   * Sign-in with the church's one account at the account service (OpenID
   * Connect, https://cont.sanctuaryvoice.com). All three or none: while they are
   * unset the team signs in exactly as before.
   */
  ACCOUNT_ISSUER: z.url().optional(),
  ACCOUNT_CLIENT_ID: z.string().min(1).optional(),
  ACCOUNT_CLIENT_SECRET: z.string().min(1).optional(),
  /**
   * Today's sign-in (passkey, password, reset) next to the account sign-in. On
   * by default; the owner turns it off once everyone has moved. It has no effect
   * while the account sign-in is not configured (nobody could sign in at all).
   */
  LOCAL_SIGNIN: z.enum(['true', 'false', '1', '0', 'on', 'off', 'yes', 'no']).default('true'),
  /**
   * ROLES-SIMPLE: the team role of everyone who signs in with the church account
   * follows the one role set at the account service (Guest, Member, Admin). Off
   * by default: until the owner turns it on, roles are set here as today. It has
   * no effect while the account sign-in is not configured.
   */
  ROLES_FROM_ACCOUNT: z.enum(['true', 'false', '1', '0', 'on', 'off', 'yes', 'no']).default('false'),

  /** Where the signed Android APK can be downloaded; shows the download button when set. */
  ANDROID_APK_URL: z.url().optional(),
  /** The Android app's package name (must match the built app). */
  ANDROID_APP_ID: z.string().min(1).default('com.sanctuaryvoice.app'),
  /**
   * SHA-256 fingerprint(s) of the certificate the APK is signed with, comma
   * separated ("AA:BB:…"). Published at /.well-known/assetlinks.json so the
   * permanent address opens the app and passkeys work inside it.
   */
  ANDROID_APP_FINGERPRINTS: z.string().optional(),
});

export type RawConfig = z.infer<typeof schema>;

/** Every variable the server reads; `.env.example` and `render.yaml` are checked against it. */
export const ENV_KEYS: readonly string[] = Object.freeze(Object.keys(schema.shape));

/**
 * A variable left blank counts as not set. Hosting dashboards and copied
 * `.env` files produce `NAME=` lines for values nobody filled in, and those
 * must mean "feature off", not "refuse to start".
 */
function withoutBlanks(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''));
}

export interface Config {
  readonly nodeEnv: NodeEnv;
  readonly isProduction: boolean;
  readonly host: string;
  readonly port: number;
  readonly databasePath: string;
  readonly publicBaseUrl: string;
  /** The team app's own origin (TEAM_ORIGIN, no path, no trailing slash), or null when the team is at /team. */
  readonly teamOrigin: string | null;
  /** Where the team app starts, without a trailing slash: the team origin, or <publicBaseUrl>/team. */
  readonly teamUrl: string;
  readonly rpId: string;
  readonly cookieSecret: string;
  readonly logLevel: RawConfig['LOG_LEVEL'];
  readonly liveMaxSessions: number;
  readonly liveSilence: { readonly thresholdDb: number; readonly holdMs: number };
  readonly emailFrom: string;
  /** The public contact address on the front page, or null when none is set. */
  readonly contactEmail: string | null;
  readonly livekit?: { readonly url: string; readonly apiKey: string; readonly apiSecret: string };
  readonly gemini?: { readonly apiKey: string };
  readonly resend?: { readonly apiKey: string };
  /** The account service (single sign-on), or null when it is not configured. */
  readonly account: { readonly issuer: string; readonly clientId: string; readonly clientSecret: string } | null;
  /** Whether passkey / password sign-in is offered. Always true while `account` is null. */
  readonly localSignIn: boolean;
  /** Roles of church-account members come from the account service (ROLES_FROM_ACCOUNT, needs the account sign-in). */
  readonly rolesFromAccount: boolean;
  readonly android: { readonly appId: string; readonly apkUrl: string | null; readonly fingerprints: readonly string[] };
  readonly features: {
    readonly liveAudio: boolean;
    readonly email: boolean;
    readonly engine: boolean;
  };
}

/** Thrown when the environment is invalid; the message lists every problem. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function randomSecret(): string {
  // 32 bytes of randomness, hex-encoded. Only used when COOKIE_SECRET is unset
  // in development or test; production requires an explicit value (see below).
  return randomBytes(32).toString('hex');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(withoutBlanks(env));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new ConfigError(`Invalid environment:\n${problems}`);
  }
  const c = parsed.data;
  const isProduction = c.NODE_ENV === 'production';

  const publicBaseUrl = (c.PUBLIC_BASE_URL ?? `http://localhost:${String(c.PORT)}`).replace(/\/+$/, '');

  const teamOrigin = c.TEAM_ORIGIN !== undefined ? new URL(c.TEAM_ORIGIN).origin : null;
  if (teamOrigin !== null && teamOrigin === new URL(publicBaseUrl).origin) {
    throw new ConfigError('TEAM_ORIGIN must be a different host from PUBLIC_BASE_URL (for example https://app.sanctuaryvoice.com).');
  }

  let cookieSecret = c.COOKIE_SECRET;
  if (cookieSecret === undefined) {
    if (isProduction) throw new ConfigError('COOKIE_SECRET is required in production (at least 16 characters).');
    cookieSecret = randomSecret();
  }

  const livekit =
    c.LIVEKIT_URL && c.LIVEKIT_API_KEY && c.LIVEKIT_API_SECRET
      ? { url: c.LIVEKIT_URL, apiKey: c.LIVEKIT_API_KEY, apiSecret: c.LIVEKIT_API_SECRET }
      : undefined;
  if (!livekit && (c.LIVEKIT_URL ?? c.LIVEKIT_API_KEY ?? c.LIVEKIT_API_SECRET)) {
    throw new ConfigError('LiveKit needs all of LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET, or none.');
  }

  const geminiKey = c.GOOGLE_API_KEY ?? c.GEMINI_API_KEY;
  const gemini = geminiKey !== undefined ? { apiKey: geminiKey } : undefined;
  const account =
    c.ACCOUNT_ISSUER && c.ACCOUNT_CLIENT_ID && c.ACCOUNT_CLIENT_SECRET
      ? Object.freeze({ issuer: c.ACCOUNT_ISSUER.replace(/\/+$/, ''), clientId: c.ACCOUNT_CLIENT_ID, clientSecret: c.ACCOUNT_CLIENT_SECRET })
      : null;
  if (account === null && (c.ACCOUNT_ISSUER ?? c.ACCOUNT_CLIENT_ID ?? c.ACCOUNT_CLIENT_SECRET)) {
    throw new ConfigError('The account sign-in needs all of ACCOUNT_ISSUER, ACCOUNT_CLIENT_ID and ACCOUNT_CLIENT_SECRET, or none.');
  }
  const localSignIn = account === null || ['true', '1', 'on', 'yes'].includes(c.LOCAL_SIGNIN);
  const rolesFromAccount = account !== null && ['true', '1', 'on', 'yes'].includes(c.ROLES_FROM_ACCOUNT);

  const resend = c.RESEND_API_KEY !== undefined ? { apiKey: c.RESEND_API_KEY } : undefined;

  return Object.freeze({
    nodeEnv: c.NODE_ENV,
    isProduction,
    host: c.HOST,
    port: c.PORT,
    databasePath: c.DATABASE_PATH,
    publicBaseUrl,
    teamOrigin,
    teamUrl: teamOrigin ?? `${publicBaseUrl}/team`,
    rpId: c.RP_ID,
    cookieSecret,
    logLevel: c.LOG_LEVEL,
    liveMaxSessions: c.LIVE_MAX_SESSIONS,
    liveSilence: Object.freeze({ thresholdDb: c.LIVE_SILENCE_THRESHOLD_DB, holdMs: c.LIVE_SILENCE_HOLD_MS }),
    emailFrom: c.EMAIL_FROM,
    contactEmail: c.CONTACT_EMAIL ?? null,
    ...(livekit ? { livekit } : {}),
    ...(gemini ? { gemini } : {}),
    ...(resend ? { resend } : {}),
    account,
    localSignIn,
    rolesFromAccount,
    android: Object.freeze({
      appId: c.ANDROID_APP_ID,
      apkUrl: c.ANDROID_APK_URL ?? null,
      // Accepts "AA:BB:…" or bare hex, any case; published as upper-case colon pairs.
      fingerprints: Object.freeze(
        (c.ANDROID_APP_FINGERPRINTS ?? '')
          .split(',')
          .map((f) => f.replace(/[^0-9a-fA-F]/g, '').toUpperCase())
          .filter((f) => f.length === 64)
          .map((f) => f.match(/../g)?.join(':') ?? f),
      ),
    }),
    features: Object.freeze({
      liveAudio: livekit !== undefined,
      email: resend !== undefined,
      engine: gemini !== undefined,
    }),
  });
}
