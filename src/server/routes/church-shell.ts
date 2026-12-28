/**
 * PWA-INSTALL: the app's shell as a church's own address (`/<slug>`) serves it.
 *
 * The page names that church's manifest from its first byte. iPhones keep a
 * home-screen app's storage apart from Safari's, so the start address in the
 * manifest is the only thing that carries the church into the installed app;
 * the default manifest would open the team pages instead.
 */
import type { AppContext } from '../context.ts';
import { escapeHtml } from '../../lib/front-page.ts';

/** The shell with the church's manifest and its name under the icon. */
export function churchShell(shell: string, church: { slug: string; name: string }): string {
  const name = escapeHtml(church.name);
  return shell
    .replace('href="/manifest.webmanifest"', () => `href="/api/churches/${encodeURIComponent(church.slug)}/manifest.webmanifest"`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${name} · Sanctuary Voice</title>\n    <meta name="apple-mobile-web-app-title" content="${name}" />`);
}

/** The shell for a church's address; null for any other page. */
export function churchPage(ctx: AppContext, shell: string, url: string): string | null {
  const word = /^\/([^/?#]+)\/?(?:[?#]|$)/.exec(url)?.[1];
  if (word === undefined) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(word);
  } catch {
    return null;
  }
  const church = ctx.churches.getBySlug(slug);
  return church ? churchShell(shell, church) : null;
}
