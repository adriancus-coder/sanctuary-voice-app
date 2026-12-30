/**
 * Public, no-account endpoints the listener app needs before and after choosing a
 * language:
 *
 *   - GET /api/churches/:slug         — the church and its event languages, for the
 *                                       choose-language screen;
 *   - GET /api/i18n/:lang             — one resolved string bundle, already in that
 *                                       language, English-filled, with the church's
 *                                       reviewed overrides applied (?church=slug).
 *
 * Minting a listener's LiveKit token and the realtime channel live in routes/live.ts.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { notFound } from '../errors.ts';
import { LISTENER_LOCALES } from '../../i18n/catalog.ts';
import { resolveBundle, nativeName, listenLine, chooseLine, builtInLocale } from '../../i18n/resolve.ts';
import { directionOf } from '../../i18n/catalog.ts';
import { resolveTeamBundle } from '../../i18n/team-catalog.ts';
import type { ListenerLanguage } from '../live/realtime.ts';
import { churchIcon } from '../../lib/church-icon.ts';
import { isValidLanguage } from '../churches/language-code.ts';

const PUBLIC_LIMIT = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

/** DEMO-CHURCH: what a listener page needs to know of a demo; nothing for a normal church. */
function demoView(ctx: AppContext, churchId: string): { demoEnded?: true; liveLimitReached?: true } {
  const s = ctx.demoMinutes.status(churchId);
  if (s.demoUntil === null) return {};
  return { ...(s.ended ? { demoEnded: true } : {}), ...(s.limitReached && !ctx.live.isRunning(churchId) ? { liveLimitReached: true } : {}) };
}

/** The church's event languages as the listener's choose-language screen shows them. */
export function listenerLanguages(ctx: AppContext, churchId: string): ListenerLanguage[] {
  return ctx.churchLanguages.list(churchId).map((l) => {
    // The church's own strings for the language, as its bundle would carry them:
    // reviewed edits over a built-in catalog, generated drafts for any other.
    const code = l.code.toLowerCase();
    const overrides = builtInLocale(code) !== null ? ctx.interfaceStrings.reviewedBundle(churchId, code) : ctx.interfaceStrings.bundle(churchId, code);
    return {
      code: l.code,
      nativeName: l.nativeName ?? nativeName(l.code),
      listenLine: listenLine(l.code, overrides),
      chooseLine: chooseLine(l.code, overrides),
      dir: directionOf(l.code),
    };
  });
}

export function registerListenerRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/churches/:slug', PUBLIC_LIMIT, (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const church = ctx.churches.getBySlug(slug);
    if (!church) throw notFound('No church at this address.');
    const languages = listenerLanguages(ctx, church.id);
    const generated = ctx.interfaceStrings.languages(church.id);
    const interfaceLocales = [...new Set([...LISTENER_LOCALES, ...generated])];
    return reply.send({
      church: { slug: church.slug, name: church.name },
      languages,
      interfaceLocales,
      // Where the Android app can be downloaded, when the team has published one.
      androidApkUrl: ctx.config.android.apkUrl,
      // "Cere căști pentru ascultare": acted on by the installed app only.
      requireHeadphones: ctx.churchSettings.get(church.id).requireHeadphones,
      // "Arată steaguri la limbi": a flag beside each language, or its code.
      showFlags: ctx.churchSettings.get(church.id).showFlags,
      // The team allows the mixer's own sound at songs (the line-out offers its balance before the service).
      songOriginal: ctx.churchSettings.get(church.id).songOriginal,
      // NEXT-PROGRAM: the coming programs from the worship app; a few, so an open page can move on to the next by itself.
      programs: ctx.bridgeStore.programs(church.id, 3),
      // DEMO-CHURCH: the demo's last day has passed (the page says so); today's live minutes are spent.
      ...demoView(ctx, church.id),
    });
  });

  // Digital Asset Links: tells Android that the app signed with this certificate
  // belongs to this site, so the permanent address opens the installed app and
  // the site's passkeys can be used inside it. Empty until a fingerprint is set.
  app.get('/.well-known/assetlinks.json', PUBLIC_LIMIT, (_request, reply) => {
    const { appId, fingerprints } = ctx.config.android;
    const statements =
      fingerprints.length === 0
        ? []
        : [
            {
              relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
              target: { namespace: 'android_app', package_name: appId, sha256_cert_fingerprints: fingerprints },
            },
          ];
    return reply.type('application/json').send(statements);
  });

  // Installed from a church's address, the app opens at that address and
  // carries the church's name under its icon.
  app.get('/api/churches/:slug/manifest.webmanifest', PUBLIC_LIMIT, (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const church = ctx.churches.getBySlug(slug);
    if (!church) throw notFound('No church at this address.');
    const icon = churchIcon(church.appIcon);
    return reply.type('application/manifest+json').send({
      name: `${church.name} · Sanctuary Voice`,
      short_name: church.name.slice(0, 24),
      id: `/${church.slug}`,
      start_url: `/${church.slug}`,
      scope: '/',
      display: 'standalone',
      background_color: '#15193a',
      theme_color: '#15193a',
      icons: [
        { src: icon.small, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: icon.large, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: icon.maskable, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  });

  // The team interface's strings (ro, en, nb; English fallback). Public: they are
  // only labels, and the sign-in screen needs them before anyone is signed in.
  app.get('/api/i18n/team/:lang', PUBLIC_LIMIT, (request, reply) => {
    const lang = (request.params as { lang: string }).lang;
    if (!isValidLanguage(lang)) throw notFound('Unknown language.');
    void reply.header('cache-control', 'public, max-age=60');
    return reply.send(resolveTeamBundle(lang));
  });

  app.get('/api/i18n/:lang', PUBLIC_LIMIT, (request, reply) => {
    const lang = (request.params as { lang: string }).lang;
    if (!isValidLanguage(lang)) throw notFound('Unknown language.');
    const query = z.object({ church: z.string().optional() }).parse(request.query);
    const code = lang.toLowerCase();
    let overrides = {};
    let pending = false;
    if (query.church !== undefined) {
      const church = ctx.churches.getBySlug(query.church);
      if (church) {
        const status = ctx.interfaceGenerator.status(church.id, code);
        overrides = status === 'built-in' ? ctx.interfaceStrings.reviewedBundle(church.id, code) : ctx.interfaceStrings.bundle(church.id, code);
        if (status === 'pending') {
          // English for now; the strings are being translated and the app asks again.
          pending = true;
          void ctx.interfaceGenerator.ensure(church.id, code);
        }
      }
    }
    const bundle = { ...resolveBundle(code, overrides), pending };
    // Bundles are safe to cache briefly; they change only when strings are added or edited.
    void reply.header('cache-control', pending ? 'no-store' : 'public, max-age=60');
    return reply.send(bundle);
  });
}
