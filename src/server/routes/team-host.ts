/**
 * The team app on its own host (TEAM_ORIGIN, e.g. https://app.sanctuaryvoice.com).
 *
 * With TEAM_ORIGIN set:
 *   - on the team host, the team pages are at the root (`/` is Live,
 *     `/members`, `/glossary`, `/settings`, `/qr`, `/invite`, `/reset`,
 *     `/worship-panel`), the
 *     API, the live channel and the app's own files are served as on any host,
 *     a leftover `/team…` address drops its prefix, and every other page (a
 *     church's address, a line-out page, the front page's own paths) moves to
 *     the same address on the main site;
 *   - on every other host, `/team` and `/team/…` move to the same page on the
 *     team host, with the query kept, so old bookmarks, emailed invitation and
 *     reset links and the installed team app land in the right place.
 * Every move is a 301. Without TEAM_ORIGIN nothing here runs and the team app
 * stays at /team.
 *
 * The team host's pages are the app's shell with one mark added
 * (`<meta name="sv-team-root">`), which tells the client that the team app is
 * at the root here. Its manifest is the team's own (name, icon, start `/`).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.ts';

/** The team app's pages, as addresses on the team host. */
export const TEAM_ROOT_PAGES: readonly string[] = Object.freeze(['/', '/members', '/glossary', '/settings', '/qr', '/invite', '/reset', '/worship-panel']);

/** The mark the client looks for: the team app is at the root of this host. */
export const TEAM_ROOT_META = '<meta name="sv-team-root" content="1" />';

/** The shell with the team mark, the team's manifest and its icons. */
export function teamShell(shell: string): string {
  const marked = shell
    .replace('href="/icons/icon.svg"', 'href="/icons/team.svg"')
    .replace('href="/icons/apple-touch-icon.png"', 'href="/icons/team-apple-touch-icon.png"');
  return marked.includes('</head>') ? marked.replace('</head>', `    ${TEAM_ROOT_META}\n  </head>`) : `${TEAM_ROOT_META}${marked}`;
}

/** The installed team app: its own name, icon and start address on the team host. */
export function teamManifest(): Record<string, unknown> {
  return {
    name: 'Sanctuary Voice Team',
    short_name: 'SV Team',
    description: 'Sanctuary Voice for the church team: run the live translation, the team and the settings.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f5b83d',
    theme_color: '#15193a',
    icons: [
      { src: '/icons/team-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/team-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/team-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/** "/settings/" and "/settings" are the same page; "" is "/". */
function normalise(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** `/team`, `/team/` or `/team/…` → the same page without the prefix ("/" for the first two); null for anything else. */
export function withoutTeamPrefix(path: string): string | null {
  if (path !== '/team' && !path.startsWith('/team/')) return null;
  const rest = path.slice('/team'.length);
  return rest === '' ? '/' : rest;
}

/** What is served the same on the team host as anywhere else: the API, the church-account sign-in, the channels, health and the app's own files. */
export function isSharedPath(path: string): boolean {
  if (path.startsWith('/api/') || path.startsWith('/auth/') || path.startsWith('/socket.io/') || path.startsWith('/.well-known/') || path.startsWith('/assets/')) return true;
  if (path === '/health' || path.startsWith('/icons/') || path.startsWith('/social/')) return true;
  // A file (sw.js, manifest.webmanifest, app-offline.html, robots.txt…): church addresses never hold a dot.
  const last = path.slice(path.lastIndexOf('/') + 1);
  return last.includes('.');
}

/** The host a request was made to, as `Host` names it (with its port when it has one), lower case. */
function requestHost(request: FastifyRequest): string {
  return request.host.toLowerCase();
}

export function registerTeamHost(app: FastifyInstance, ctx: AppContext, options: { shell?: string }): void {
  const teamOrigin = ctx.config.teamOrigin;
  if (teamOrigin === null) return;
  const teamHost = new URL(teamOrigin).host.toLowerCase();
  const mainOrigin = new URL(ctx.config.publicBaseUrl).origin;
  const shell = options.shell !== undefined ? teamShell(options.shell) : undefined;
  const manifest = JSON.stringify(teamManifest());

  app.addHook('onRequest', async (request, reply) => {
    const url = request.url;
    const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
    const path = url.split('?', 1)[0] ?? '/';
    const readOnly = request.method === 'GET' || request.method === 'HEAD';

    if (requestHost(request) !== teamHost) {
      // The main site (and any other name of this service): the team has moved.
      const rest = withoutTeamPrefix(path);
      if (rest === null || !readOnly) return undefined;
      return reply.redirect(`${teamOrigin}${rest}${query}`, 301);
    }

    // The team host.
    if (path === '/manifest.webmanifest' && readOnly) {
      return reply.header('Cache-Control', 'no-cache').type('application/manifest+json').send(manifest);
    }
    if ((path === '/index.html' || path === '/front.html') && readOnly && shell !== undefined) {
      return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(shell);
    }
    if (isSharedPath(path)) return undefined;
    if (!readOnly) return undefined; // not a page: the API's own 404 answers
    const rest = withoutTeamPrefix(path);
    if (rest !== null) return reply.redirect(`${rest}${query}`, 301);
    if (TEAM_ROOT_PAGES.includes(normalise(path))) {
      // Without a built client (development, tests without a shell) the request goes on as before.
      if (shell === undefined) return undefined;
      return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(shell);
    }
    // Not a team page: a church's address, a line-out page, the style guide… on the main site.
    return reply.redirect(`${mainOrigin}${path}${query}`, 301);
  });
}
