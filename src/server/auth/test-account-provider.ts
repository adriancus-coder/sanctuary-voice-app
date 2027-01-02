/**
 * For tests only: a real OpenID Connect provider (`oidc-provider`, the library
 * the account service itself is built on), configured the way
 * cont.sanctuaryvoice.com is (sanctuary-account's src/server/oidc/provider.ts):
 * code flow with required PKCE, the scopes `openid profile email access roles`,
 * the claims `apps` and `app_roles` (ROLES-SIMPLE), rotating refresh tokens, RP-initiated and back-channel logout,
 * no consent screen. The sign-in screen is replaced by "sign in as whoever
 * the test says": `signInAs(sub)`.
 *
 * Also a tiny browser (`TestBrowser`) that follows redirects and keeps cookies
 * per origin, so a test walks the same addresses a real browser would.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair } from 'jose';
import Provider, { type Configuration } from 'oidc-provider';

export interface TestPerson {
  readonly sub: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** The church keys for the client, or null when the app was not given to this person. */
  churches: string[] | null;
  /** Church key → guest | member | admin (claim `app_roles`, scope `roles`); left out when not set. */
  roles?: Record<string, string>;
  /** TEAM-ROLES: church key → role and ticks (claim `church_roles`, scope `roles`); left out when not set. */
  churchRoles?: Record<string, { role: string; duties: string[] }>;
  /** DEMO-CHURCH: church key → { name, demo_until, live_minutes_per_day } (claim `church_info`, scope `access`); left out when not set. */
  churchInfo?: Record<string, { name: string; demo_until: string | null; live_minutes_per_day: number | null }>;
  /** A disabled person: findAccount answers nothing, so a refresh fails with invalid_grant. */
  disabled?: boolean;
}

export interface TestProviderOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly postLogoutRedirectUri: string;
  readonly backchannelLogoutUri: string;
  /** Use this port (so the issuer can be known before it starts); 0 picks one. */
  readonly port?: number;
}

export interface TestProvider {
  readonly issuer: string;
  readonly people: Map<string, TestPerson>;
  /** The person the next sign-in screen signs in. */
  signInAs(sub: string): void;
  /** Stops answering (the account service is down) and starts again. */
  stop(): Promise<void>;
  restart(): Promise<void>;
  close(): Promise<void>;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => { resolve(); }));
  return port;
}

export async function startTestProvider(options: TestProviderOptions): Promise<TestProvider> {
  const port = options.port ?? (await freePort());
  const issuer = `http://127.0.0.1:${String(port)}`;
  const people = new Map<string, TestPerson>();
  let current: string | null = null;

  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const signingKey = { ...(await exportJWK(privateKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };

  const configuration: Configuration = {
    jwks: { keys: [signingKey] as NonNullable<Configuration['jwks']>['keys'] },
    clients: [
      {
        client_id: options.clientId,
        client_secret: options.clientSecret,
        redirect_uris: [options.redirectUri],
        post_logout_redirect_uris: [options.postLogoutRedirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'client_secret_basic',
        scope: 'openid profile email access roles',
        backchannel_logout_uri: options.backchannelLogoutUri,
        backchannel_logout_session_required: true,
      },
    ],
    claims: { openid: ['sub'], profile: ['name', 'locale'], email: ['email', 'email_verified'], access: ['apps', 'church_info'], roles: ['app_roles', 'church_roles'] },
    scopes: ['openid', 'offline_access'],
    conformIdTokenClaims: false,
    responseTypes: ['code'],
    pkce: { required: () => true },
    cookies: { keys: ['test-provider-cookie-key-0123456789'] },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: true },
      backchannelLogout: { enabled: true },
      rpInitiatedLogout: { enabled: true },
    },
    issueRefreshToken: () => true,
    rotateRefreshToken: true,
    interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
    loadExistingGrant: async (ctx) => {
      const client = ctx.oidc.client;
      const session = ctx.oidc.session;
      if (!client || !session?.accountId) return undefined;
      const grantId = session.grantIdFor(client.clientId);
      let grant = grantId ? await ctx.oidc.provider.Grant.find(grantId) : undefined;
      grant ??= new ctx.oidc.provider.Grant({ clientId: client.clientId, accountId: session.accountId });
      grant.addOIDCScope(client.scope ?? 'openid');
      await grant.save();
      return grant;
    },
    findAccount: (_ctx, sub) => {
      const person = people.get(sub);
      if (!person || person.disabled === true) return undefined;
      return {
        accountId: sub,
        claims: () => ({
          sub,
          name: person.name,
          email: person.email,
          email_verified: person.emailVerified,
          locale: 'ro',
          ...(person.churches !== null ? { apps: { [options.clientId]: person.churches } } : {}),
          ...(person.roles !== undefined ? { app_roles: person.roles } : {}),
          ...(person.churchRoles !== undefined ? { church_roles: person.churchRoles } : {}),
          ...(person.churchInfo !== undefined ? { church_info: person.churchInfo } : {}),
        }),
      };
    },
    // The library refuses to call private addresses; the back-channel goes to 127.0.0.1 here.
    fetch: (url: string | URL | Request, init?: RequestInit & { dispatcher?: unknown }) => {
      delete init?.dispatcher;
      return fetch(url, init);
    },
  };
  const provider = new Provider(issuer, configuration);
  const callback = provider.callback();

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.url?.startsWith('/interaction/') === true) {
      void (async () => {
        try {
          await provider.interactionDetails(req, res);
          if (current === null) throw new Error('nobody to sign in');
          await provider.interactionFinished(req, res, { login: { accountId: current } }, { mergeWithLastSubmission: false });
        } catch (err) {
          res.statusCode = 500;
          res.end(String(err));
        }
      })();
      return;
    }
    void callback(req, res);
  };

  let server: Server = createServer(handle);
  const listen = async (): Promise<void> => {
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  };
  const stopServer = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => { resolve(); }));
  };
  await listen();

  return {
    issuer,
    people,
    signInAs: (sub) => {
      current = sub;
    },
    stop: stopServer,
    restart: async () => {
      server = createServer(handle);
      await listen();
    },
    close: async () => {
      if (server.listening) await stopServer();
    },
  };
}

/** A browser for tests: follows redirects, keeps cookies per origin, can submit a simple form. */
export class TestBrowser {
  readonly #jars = new Map<string, Map<string, string>>();

  #jar(url: URL): Map<string, string> {
    let jar = this.#jars.get(url.origin);
    if (!jar) {
      jar = new Map();
      this.#jars.set(url.origin, jar);
    }
    return jar;
  }

  cookie(origin: string, name: string): string | undefined {
    return this.#jars.get(origin)?.get(name);
  }

  /** One request without following redirects; cookies captured. */
  async request(url: string, init: { method?: string; body?: string; contentType?: string } = {}): Promise<Response> {
    const target = new URL(url);
    const jar = this.#jar(target);
    const headers: Record<string, string> = {};
    if (jar.size > 0) headers['cookie'] = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (init.contentType !== undefined) headers['content-type'] = init.contentType;
    const res = await fetch(target, { method: init.method ?? 'GET', headers, redirect: 'manual', ...(init.body !== undefined ? { body: init.body } : {}) });
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a) || /^\s*expires=Thu, 01 Jan 1970/i.test(a));
      if (value === '' || expired) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  }

  /** Follows redirects from `url` and returns the last response and its address. */
  async go(url: string, init: { method?: string; body?: string; contentType?: string } = {}): Promise<{ res: Response; url: string }> {
    let current = url;
    let res = await this.request(current, init);
    for (let i = 0; i < 20 && res.status >= 300 && res.status < 400; i++) {
      const location = res.headers.get('location');
      if (location === null) break;
      current = new URL(location, current).href;
      res = await this.request(current);
    }
    return { res, url: current };
  }

  /** Submits the first form of an HTML page with its hidden fields plus `extra`, following redirects. */
  async submitForm(pageUrl: string, html: string, extra: Record<string, string>): Promise<{ res: Response; url: string }> {
    const action = /<form[^>]*action="([^"]*)"/i.exec(html)?.[1] ?? pageUrl;
    const fields = new URLSearchParams();
    for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
      const name = /name="([^"]*)"/.exec(m[0])?.[1];
      const value = /value="([^"]*)"/.exec(m[0])?.[1] ?? '';
      if (name !== undefined) fields.set(name, value);
    }
    for (const [k, v] of Object.entries(extra)) fields.set(k, v);
    return this.go(new URL(action, pageUrl).href, { method: 'POST', body: fields.toString(), contentType: 'application/x-www-form-urlencoded' });
  }
}
