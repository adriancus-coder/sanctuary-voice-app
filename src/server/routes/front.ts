/**
 * The front page at `/`: what Sanctuary Voice is, in Romanian, Norwegian,
 * English or Russian, with a way in for someone sitting in a service. It is
 * the built `client/front.html` filled in per language (src/lib/front-page.ts)
 * and kept in memory; nothing about the visitor is read except the language
 * their browser asks for.
 */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { churchSlugFromInput } from '../../lib/church-address.ts';
import { pickFrontLocale, renderFrontPage } from '../../lib/front-page.ts';
import type { FrontLocale } from '../../i18n/front-catalog.ts';

export interface FrontOptions {
  /** The built front page, with its placeholders. */
  template: string;
  /** The app's shell (index.html), for the installed app. */
  shell?: string;
}

export function registerFrontRoutes(app: FastifyInstance, ctx: AppContext, options: FrontOptions): void {
  const pages = new Map<FrontLocale, string>();
  const page = (locale: FrontLocale): string => {
    let html = pages.get(locale);
    if (html === undefined) {
      html = renderFrontPage(options.template, { locale, baseUrl: ctx.config.publicBaseUrl, contactEmail: ctx.config.contactEmail, teamUrl: ctx.config.teamOrigin ?? '/team' });
      pages.set(locale, html);
    }
    return html;
  };

  // No request limit here: `/` is also where the installed app starts, and a
  // whole room of phones can share one network address. The pages are in memory.
  app.get('/', (request, reply) => {
    const query = request.query as { lang?: unknown; church?: unknown };
    // The Android app is not a visitor. Its web view names the app on every
    // request, so it gets the app's shell straight away, as before the front
    // page existed, and downloads nothing of this page. (A web view that does
    // not send the header is caught by the page's own first script instead.)
    if (options.shell !== undefined && request.headers['x-requested-with'] === ctx.config.android.appId) {
      return reply.header('Vary', 'Accept-Language, X-Requested-With').header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(options.shell);
    }
    // The "join a service" form without its script: the address arrives as ?church=.
    if (typeof query.church === 'string') {
      const slug = churchSlugFromInput(query.church);
      if (slug !== null && ctx.churches.getBySlug(slug)) return reply.redirect(`/${slug}`, 303);
    }
    const accept = request.headers['accept-language'];
    const locale = pickFrontLocale(typeof query.lang === 'string' ? query.lang : undefined, accept);
    return reply
      .header('Content-Language', locale)
      .header('Vary', 'Accept-Language, X-Requested-With')
      .header('Cache-Control', 'no-cache')
      .type('text/html; charset=utf-8')
      .send(page(locale));
  });

  // The template's own file name is not an address of the site.
  app.get('/front.html', (_request, reply) => reply.redirect('/', 301));
}
