/**
 * Where the team app is mounted: at `/team` on the main site, or at the root
 * of its own host (TEAM_ORIGIN, app.sanctuaryvoice.com), where the server marks
 * every team page with `<meta name="sv-team-root">`.
 *
 * Inside the app every page has one name, its place under `/team` ("/team",
 * "/team/settings", "/team/invite"), whatever host it runs on. `teamHref`
 * turns that name into the address to link to here, and `teamPageOf` turns an
 * address back into the name, so the routing and the screens never need to
 * know which host they are on.
 */

export type TeamBase = '/team' | '';

let base: TeamBase = '/team';

/** The mount point in use: '' at the root of the team host, '/team' elsewhere. */
export function teamBase(): TeamBase {
  return base;
}

/** Set once at start-up (main.tsx); tests set it too. */
export function setTeamBase(next: TeamBase): void {
  base = next;
}

/** True when this page came from the team host (the server's mark is in the page). */
export function servedAtTeamRoot(doc: { querySelector(selectors: string): unknown }): boolean {
  return doc.querySelector('meta[name="sv-team-root"]') !== null;
}

/**
 * The address of a team page here, from its name under /team, keeping any query
 * or `#place`: "/team/settings#speaker" → "/settings#speaker" at the root,
 * unchanged under /team. A path that is not a team page is returned as it is.
 */
export function teamHref(name: string, at: TeamBase = base): string {
  if (at === '/team') return name;
  const cut = name.search(/[?#]/);
  const path = cut === -1 ? name : name.slice(0, cut);
  const rest = cut === -1 ? '' : name.slice(cut);
  if (path !== '/team' && !path.startsWith('/team/')) return name;
  const inner = path.slice('/team'.length);
  return `${inner === '' || inner === '/' ? '/' : inner}${rest}`;
}

/** The name under /team of an address here (a path only): "/settings" → "/team/settings" at the root, "/" → "/team". */
export function teamPageOf(pathname: string, at: TeamBase = base): string {
  const trimmed = pathname.replace(/\/+$/, '');
  if (at === '/team') return trimmed === '' ? '/' : trimmed;
  return trimmed === '' ? '/team' : `/team${trimmed}`;
}
