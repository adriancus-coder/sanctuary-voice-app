/**
 * Moving between the team app's tabs (Live, Team, Glossary, Settings) inside
 * the page, so that the microphone, its sending to the room and the live
 * connection, which belong to the app and not to one screen, keep running.
 *
 * Every tab keeps its own address: a click pushes it onto the history
 * (`history.pushState`, which does not fire `popstate`), the back and forward
 * buttons fire `popstate` and the app follows, and a reload or a shared link
 * opens the right tab because the server answers every /team address with the
 * same app.
 *
 * Only links to the four tabs are handled here. Everything else (the printable
 * QR page, line-out pages in a new tab, links on the same page such as
 * `#speaker`, other sites, a click with a modifier key) is left to the browser.
 */
import { signal, type Signal } from '@preact/signals';
import { teamPageOf } from './base.ts';

export type TeamPage = 'translate' | 'team' | 'glossary' | 'settings';

/** Each tab's name under /team (its address on the main site; `teamHref` gives the address on the team host). */
export const TAB_PATHS: Readonly<Record<TeamPage, string>> = {
  translate: '/team',
  team: '/team/members',
  glossary: '/team/glossary',
  settings: '/team/settings',
};

/** "/team/" and "/team" are the same address. */
export function normalizePath(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** The tab a page name (under /team) opens, or null when it is not one of the four. */
export function tabOfPath(path: string): TeamPage | null {
  const normal = normalizePath(path);
  for (const [page, tabPath] of Object.entries(TAB_PATHS) as [TeamPage, string][]) if (tabPath === normal) return page;
  return null;
}

/**
 * Addresses of the team app that are not the operator's working pages: the
 * printable QR sheet (opened in its own tab) and the pages behind an emailed
 * link. They never take the microphone.
 */
export function holdsLiveSession(path: string): boolean {
  return !['/team/qr', '/team/invite', '/team/reset'].includes(normalizePath(path));
}

export interface PlaceLike {
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

export interface LinkClick {
  /** The link's resolved address (`a.href`). */
  readonly href: string;
  /** The link's `target` attribute ('' when absent). */
  readonly target: string;
  readonly download: boolean;
  readonly button: number;
  readonly modifier: boolean;
  readonly defaultPrevented: boolean;
}

/**
 * Where a click on a link should take the app without loading a page, or null
 * when the browser should handle it as usual.
 */
export function inAppTarget(click: LinkClick, here: PlaceLike): string | null {
  if (click.defaultPrevented || click.button !== 0 || click.modifier || click.download) return null;
  if (click.target !== '' && click.target !== '_self') return null;
  let url: URL;
  try {
    url = new URL(click.href, here.origin + here.pathname);
  } catch {
    return null;
  }
  if (url.origin !== here.origin || tabOfPath(teamPageOf(url.pathname)) === null) return null;
  const samePage = normalizePath(url.pathname) === normalizePath(here.pathname) && url.search === here.search;
  // A link to a place on the same page (#speaker): the browser scrolls there by itself.
  if (samePage && url.hash !== '') return null;
  return `${normalizePath(url.pathname)}${url.search}${url.hash}`;
}

export interface WindowLike {
  readonly location: PlaceLike;
  readonly history: { pushState(data: unknown, unused: string, url?: string | URL | null): void };
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
}

/** How the app arrived at the current address: a click in the app, or back/forward. */
export type NavKind = 'push' | 'pop';

export class TeamRouter {
  /** The current page's name under /team, normalised ("/team/settings"), whichever host the app is on. */
  readonly path: Signal<string>;
  /** Bumped on every move, so a screen can scroll and move focus even when the path stays the same. */
  readonly moves = signal(0);
  #lastKind: NavKind = 'push';
  readonly #win: WindowLike;
  readonly #onPop = (): void => {
    this.#lastKind = 'pop';
    this.path.value = teamPageOf(this.#win.location.pathname);
    this.moves.value++;
  };

  constructor(win: WindowLike) {
    this.#win = win;
    this.path = signal(teamPageOf(win.location.pathname));
  }

  get lastKind(): NavKind {
    return this.#lastKind;
  }

  /** The tab now open, or null on an address that is not a tab. */
  get page(): TeamPage | null {
    return tabOfPath(this.path.value);
  }

  start(): void {
    this.#win.addEventListener('popstate', this.#onPop);
  }

  stop(): void {
    this.#win.removeEventListener('popstate', this.#onPop);
  }

  /** Goes to a tab's address (as linked here) inside the page. Going to the address already open does nothing. */
  go(to: string): void {
    const here = this.#win.location;
    const url = new URL(to, here.origin + here.pathname);
    const next = `${normalizePath(url.pathname)}${url.search}${url.hash}`;
    if (next === `${normalizePath(here.pathname)}${here.search}${here.hash}`) return;
    this.#win.history.pushState(null, '', next);
    this.#lastKind = 'push';
    this.path.value = teamPageOf(url.pathname);
    this.moves.value++;
  }
}
