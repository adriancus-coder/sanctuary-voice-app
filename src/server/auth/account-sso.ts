/**
 * Sign-in with the church's one account at the account service
 * (https://cont.sanctuaryvoice.com), an OpenID Connect provider.
 *
 * Everything that is protocol is done by `openid-client` (discovery, the
 * authorization request with PKCE, the code exchange and its ID-token checks,
 * refresh, the end-session address) and `jose` (verifying the back-channel
 * logout token against the provider's published keys). Nothing here builds or
 * checks a token by hand; this module only decides what the app does with the
 * answers: which team member signs in, in which church, and when a session
 * ends. See sanctuary-account's docs/INTEGRATION.md, which this follows.
 *
 * The account service says who the person is and in which churches they may
 * use Sanctuary Voice (claim `apps`, the church keys = church slugs). With
 * ROLES_FROM_ACCOUNT on, the app also asks for the scope `roles` and reads the
 * role per church (claims `church_roles` and `app_roles`, rolesFromClaims), which
 * account-roles.ts turns into this app's roles. Off, roles stay this app's own.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import * as oidc from 'openid-client';
import type { Config } from '../config.ts';

/** The four scopes the account service expects (INTEGRATION.md, section 3). */
export const ACCOUNT_SCOPES = 'openid profile email access';
/** With ROLES_FROM_ACCOUNT on: the same plus `roles`, which brings the claims `app_roles` and `church_roles`. */
export const ACCOUNT_SCOPES_WITH_ROLES = `${ACCOUNT_SCOPES} roles`;

/** The one role a person has in an app in a church at the account service. */
export type AccountRole = 'guest' | 'member' | 'admin';
const ACCOUNT_ROLES: readonly string[] = ['guest', 'member', 'admin'];
/** TEAM-ROLES: the one role a person has in a church, the same for every app. */
const TEAM_ROLES: readonly string[] = ['owner', 'leader', 'operator', 'member'];
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
/** How long a request to the account service may take before it counts as unreachable. */
const TIMEOUT_SECONDS = 8;

/** What the app keeps between sending the browser away and its return (in a signed cookie). */
export interface PendingSignIn {
  readonly verifier: string;
  readonly state: string;
  readonly nonce: string;
  /** Where to go after signing in (a path on the team app). */
  readonly next: string;
}

/** Who signed in, as the account service says it. */
export interface AccountIdentity {
  readonly sub: string;
  readonly sid: string | null;
  readonly name: string | null;
  readonly email: string | null;
  readonly emailVerified: boolean;
  /** The church keys this person may use Sanctuary Voice in; null when the app was not given to them. */
  readonly churches: readonly string[] | null;
  /** Church key → the role set at the account service (rolesFromClaims); null when the token carries none. */
  readonly roles: Readonly<Record<string, AccountRole>> | null;
  /**
   * DEMO-CHURCH: church key → name, demo end date and daily live minutes (claim
   * `church_info`, scope `access`); null when the token carries none (an older
   * account service).
   */
  readonly churchInfo: Readonly<Record<string, ChurchInfo>> | null;
  readonly idToken: string;
  readonly refreshToken: string | null;
}

/** One entry of the `church_info` claim. */
export interface ChurchInfo {
  readonly name: string;
  /** The demo's last day (YYYY-MM-DD, Europe/Oslo); null = not a demo. */
  readonly demoUntil: string | null;
  /** Minutes of live translation per day; null = no limit. */
  readonly liveMinutesPerDay: number | null;
}

/** The outcome of a refresh: the new identity, or why the session must end, or that the service could not be reached. */
export type RefreshOutcome =
  | { readonly kind: 'ok'; readonly identity: AccountIdentity }
  | { readonly kind: 'ended' }
  | { readonly kind: 'unreachable'; readonly error: string };

/** The account service could not be reached (down, a timeout, a bad answer to discovery). */
export class AccountUnreachableError extends Error {
  constructor(cause: unknown) {
    super(`account service unreachable: ${String(cause)}`);
    this.name = 'AccountUnreachableError';
  }
}

/** The OAuth `error` code of a failed request, when the provider answered with one. */
function oauthError(err: unknown): string | null {
  if (typeof err === 'object' && err !== null && 'error' in err && typeof err.error === 'string') return err.error;
  return null;
}

function claimString(claims: Record<string, unknown>, key: string): string | null {
  const v = claims[key];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** The church keys for this client from the `apps` claim; null when the client is not listed. */
export function churchesFromClaims(claims: Record<string, unknown>, clientId: string): readonly string[] | null {
  const apps = claims['apps'];
  if (typeof apps !== 'object' || apps === null) return null;
  const entry = (apps as Record<string, unknown>)[clientId];
  if (!Array.isArray(entry)) return null;
  return entry.filter((k): k is string => typeof k === 'string');
}

/**
 * Church key → role, from two claims of the scope `roles`; null when the token has neither.
 *
 *   - `church_roles` (TEAM-ROLES): the person's one role in the church, with ticks,
 *     `{ role, duties }`. Owner → admin; the tick `translation` → member (runs the
 *     translation); anyone else → guest (looks). It wins where it names the church.
 *   - `app_roles` (ROLES-SIMPLE): the older role of this app only, for churches whose
 *     person has no role set yet, and for an account service that sends nothing newer.
 *
 * Unknown values are left out.
 */
export function rolesFromClaims(claims: Record<string, unknown>): Readonly<Record<string, AccountRole>> | null {
  const older = record(claims['app_roles']);
  const newer = record(claims['church_roles']);
  if (older === null && newer === null) return null;
  const out: Record<string, AccountRole> = {};
  for (const [key, value] of Object.entries(older ?? {})) {
    if (typeof value === 'string' && ACCOUNT_ROLES.includes(value)) out[key] = value as AccountRole;
  }
  for (const [key, value] of Object.entries(newer ?? {})) {
    const entry = record(value);
    if (entry === null || typeof entry['role'] !== 'string' || !TEAM_ROLES.includes(entry['role'])) continue;
    const ticks: readonly unknown[] = Array.isArray(entry['duties']) ? entry['duties'] : [];
    out[key] = entry['role'] === 'owner' ? 'admin' : entry['role'] !== 'member' && ticks.includes('translation') ? 'member' : 'guest';
  }
  return out;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Church key → info from the `church_info` claim; entries without a usable name
 * are left out, a malformed date or limit counts as none; null when there is no
 * such claim.
 */
export function churchInfoFromClaims(claims: Record<string, unknown>): Readonly<Record<string, ChurchInfo>> | null {
  const raw = claims['church_info'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, ChurchInfo> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue;
    const v = value as Record<string, unknown>;
    const name = typeof v['name'] === 'string' ? v['name'].trim() : '';
    if (name.length === 0) continue;
    const until = v['demo_until'];
    const minutes = v['live_minutes_per_day'];
    out[key] = {
      name,
      demoUntil: typeof until === 'string' && DAY.test(until) ? until : null,
      liveMinutesPerDay: typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0 ? minutes : null,
    };
  }
  return out;
}

export class AccountSignIn {
  readonly #settings: NonNullable<Config['account']>;
  readonly #insecure: boolean;
  readonly #scope: string;
  /** Where the account service sends the browser back to, and where it may send it after a sign-out. */
  readonly redirectUri: string;
  readonly postLogoutRedirectUri: string;
  #config: Promise<oidc.Configuration> | null = null;
  #jwks: JWTVerifyGetKey | null = null;

  constructor(config: Config) {
    if (config.account === null) throw new Error('the account sign-in is not configured');
    this.#settings = config.account;
    this.#scope = config.rolesFromAccount ? ACCOUNT_SCOPES_WITH_ROLES : ACCOUNT_SCOPES;
    // Plain http only for a local provider while developing and testing.
    this.#insecure = !config.isProduction && config.account.issuer.startsWith('http://');
    const teamOrigin = config.teamOrigin ?? new URL(config.publicBaseUrl).origin;
    this.redirectUri = `${teamOrigin}/auth/callback`;
    this.postLogoutRedirectUri = config.teamUrl;
  }

  get clientId(): string {
    return this.#settings.clientId;
  }

  /** The provider's configuration from its discovery document, fetched once; a failure is tried again next time. */
  async configuration(): Promise<oidc.Configuration> {
    this.#config ??= this.#discover().catch((err: unknown) => {
      this.#config = null;
      throw err;
    });
    return this.#config;
  }

  #discover(): Promise<oidc.Configuration> {
    return oidc
      .discovery(new URL(this.#settings.issuer), this.#settings.clientId, this.#settings.clientSecret, oidc.ClientSecretBasic(this.#settings.clientSecret), {
        timeout: TIMEOUT_SECONDS,
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- deliberate: a local http provider, never in production
        ...(this.#insecure ? { execute: [oidc.allowInsecureRequests] } : {}),
      })
      .catch((err: unknown) => {
        throw new AccountUnreachableError(err);
      });
  }

  /**
   * Discovery read afresh before a browser is sent away: when the account
   * service is down, the person is told so on the team page (with today's
   * sign-in) instead of landing on the browser's own error page.
   */
  async #fresh(): Promise<oidc.Configuration> {
    const config = await this.#discover();
    this.#config = Promise.resolve(config);
    return config;
  }

  /** Starts a sign-in: the address to send the browser to, and what to remember until it returns. */
  async start(next: string): Promise<{ url: string; pending: PendingSignIn }> {
    const config = await this.#fresh();
    const verifier = oidc.randomPKCECodeVerifier();
    const pending: PendingSignIn = { verifier, state: oidc.randomState(), nonce: oidc.randomNonce(), next };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri,
      scope: this.#scope,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state: pending.state,
      nonce: pending.nonce,
    });
    return { url: url.href, pending };
  }

  /** The browser came back: exchange the code (the library checks state, nonce, iss, aud, exp and the signature). */
  async finish(currentUrl: URL, pending: PendingSignIn): Promise<AccountIdentity> {
    const config = await this.configuration();
    const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    return this.#identity(tokens, null);
  }

  /**
   * Re-reads the access with the refresh token, in the background. `ended`
   * when the provider refuses it (signed out, account disabled): the session
   * must end. `unreachable` for anything else: the session is kept.
   */
  async refresh(refreshToken: string): Promise<RefreshOutcome> {
    let config: oidc.Configuration;
    try {
      config = await this.configuration();
    } catch (err) {
      return { kind: 'unreachable', error: String(err) };
    }
    try {
      const tokens = await oidc.refreshTokenGrant(config, refreshToken);
      return { kind: 'ok', identity: this.#identity(tokens, refreshToken) };
    } catch (err) {
      const code = oauthError(err);
      if (code === 'invalid_grant' || code === 'unauthorized_client' || code === 'invalid_client') return { kind: 'ended' };
      return { kind: 'unreachable', error: code ?? String(err) };
    }
  }

  /** Where to send the browser so the account session ends too (RP-initiated logout). */
  async endSessionUrl(idToken: string | null): Promise<string> {
    const config = await this.configuration();
    const params: Record<string, string> =
      idToken !== null
        ? { id_token_hint: idToken, post_logout_redirect_uri: this.postLogoutRedirectUri }
        : { client_id: this.#settings.clientId, post_logout_redirect_uri: this.postLogoutRedirectUri };
    return oidc.buildEndSessionUrl(config, params).href;
  }

  /**
   * Checks a back-channel logout token: signed by the provider's keys, for this
   * client, from this issuer, with the logout event and without a nonce.
   * Returns who to sign out, or throws.
   */
  async verifyLogoutToken(token: string): Promise<{ sub: string | null; sid: string | null }> {
    const config = await this.configuration();
    const meta = config.serverMetadata();
    if (meta.jwks_uri === undefined) throw new Error('the provider publishes no keys');
    this.#jwks ??= createRemoteJWKSet(new URL(meta.jwks_uri), { timeoutDuration: TIMEOUT_SECONDS * 1000 });
    const { payload } = await jwtVerify(token, this.#jwks, { issuer: meta.issuer, audience: this.#settings.clientId, algorithms: ['RS256'] });
    const events = payload['events'];
    if (typeof events !== 'object' || events === null || !(LOGOUT_EVENT in events)) throw new Error('not a logout token');
    if ('nonce' in payload) throw new Error('a logout token carries no nonce');
    const sub = typeof payload.sub === 'string' ? payload.sub : null;
    const sid = typeof payload['sid'] === 'string' ? payload['sid'] : null;
    if (sub === null && sid === null) throw new Error('a logout token names a person or a session');
    return { sub, sid };
  }

  #identity(tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers, previousRefresh: string | null): AccountIdentity {
    const claims = tokens.claims() as Record<string, unknown> | undefined;
    if (claims === undefined || tokens.id_token === undefined) throw new Error('the account service sent no ID token');
    const sub = claimString(claims, 'sub');
    if (sub === null) throw new Error('the ID token names no person');
    return {
      sub,
      sid: claimString(claims, 'sid'),
      name: claimString(claims, 'name'),
      email: claimString(claims, 'email'),
      emailVerified: claims['email_verified'] === true,
      churches: churchesFromClaims(claims, this.#settings.clientId),
      roles: rolesFromClaims(claims),
      churchInfo: churchInfoFromClaims(claims),
      idToken: tokens.id_token,
      refreshToken: tokens.refresh_token ?? previousRefresh,
    };
  }
}
