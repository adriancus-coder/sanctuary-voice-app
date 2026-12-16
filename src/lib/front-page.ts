/**
 * The front page (the page at `/`): which of its four languages a visitor
 * gets, and the page itself, filled in from its template.
 *
 * The template is `client/front.html`. It holds the page's structure once;
 * every text is a `{{t:key}}` placeholder filled from the front catalog, and a
 * few `{{name}}` placeholders carry what depends on the address or the
 * language (the switch, the links to the other languages, the contact line).
 * The server fills the built template per request; the development server
 * fills the source one the same way.
 */
import { FRONT_CATALOG, FRONT_FALLBACK_LOCALE, FRONT_LOCALES, FRONT_LOCALE_NAMES, type FrontKey, type FrontLocale } from '../i18n/front-catalog.ts';

export function isFrontLocale(value: unknown): value is FrontLocale {
  return typeof value === 'string' && (FRONT_LOCALES as readonly string[]).includes(value);
}

/** A browser language tag ("nb-NO", "no", "ro-MD") as one of the four, or null. */
function fromLanguageTag(tag: string): FrontLocale | null {
  const primary = tag.trim().toLowerCase().split('-', 1)[0] ?? '';
  if (primary === 'ro' || primary === 'mo') return 'ro';
  if (primary === 'nb' || primary === 'no' || primary === 'nn') return 'nb';
  if (primary === 'en') return 'en';
  if (primary === 'ru') return 'ru';
  return null;
}

/**
 * The language of the page: the one asked for in the address (`?lang=`), else
 * the first of the browser's languages that the page has, else English.
 */
export function pickFrontLocale(asked: string | undefined, acceptLanguage: string | undefined): FrontLocale {
  if (isFrontLocale(asked)) return asked;
  const wanted = (acceptLanguage ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.split(';');
      const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      const weight = q === undefined ? 1 : Number(q);
      return { tag, weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const entry of wanted) {
    const locale = fromLanguageTag(entry.tag);
    if (locale !== null) return locale;
  }
  return FRONT_FALLBACK_LOCALE;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** How social networks name each language. */
const OG_LOCALE: Record<FrontLocale, string> = { ro: 'ro_RO', nb: 'nb_NO', en: 'en_GB', ru: 'ru_RU' };
/** The short code shown on the switch. Norwegian is "NO" to its readers. */
const SWITCH_CODE: Record<FrontLocale, string> = { ro: 'RO', nb: 'NO', en: 'EN', ru: 'RU' };

export interface FrontPageOptions {
  locale: FrontLocale;
  /** The site's public address without a trailing slash, e.g. https://sanctuaryvoice.com. */
  baseUrl: string;
  /** Where a church writes to ask for Sanctuary Voice; null shows the team sign-in instead. */
  contactEmail: string | null;
  /** Where the team app is: its own origin (TEAM_ORIGIN) when it has one, else `/team` (the default). */
  teamUrl?: string;
}

function teamHref(options: FrontPageOptions): string {
  return escapeHtml(options.teamUrl ?? '/team');
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl.replace(/^[a-z]+:\/\//i, '');
  }
}

/** One catalog string, ready for HTML text or a quoted attribute. */
function text(locale: FrontLocale, key: FrontKey, options: FrontPageOptions): string {
  return escapeHtml(FRONT_CATALOG[locale][key].replaceAll('{host}', hostOf(options.baseUrl)));
}

function languageSwitch(options: FrontPageOptions): string {
  const links = FRONT_LOCALES.map((locale) => {
    const current = locale === options.locale ? ' aria-current="true"' : '';
    const name = escapeHtml(FRONT_LOCALE_NAMES[locale]);
    return `<a href="/?lang=${locale}" hreflang="${locale}" lang="${locale}" data-lang="${locale}" aria-label="${name}" title="${name}"${current}>${SWITCH_CODE[locale]}</a>`;
  }).join('');
  return `<div class="lang" role="group" aria-label="${text(options.locale, 'nav.language', options)}">${links}</div>`;
}

function alternates(options: FrontPageOptions): string {
  const base = escapeHtml(options.baseUrl);
  const lines = FRONT_LOCALES.map((locale) => `<link rel="alternate" hreflang="${locale}" href="${base}/?lang=${locale}">`);
  lines.push(`<link rel="alternate" hreflang="x-default" href="${base}/">`);
  for (const locale of FRONT_LOCALES) {
    if (locale !== options.locale) lines.push(`<meta property="og:locale:alternate" content="${OG_LOCALE[locale]}">`);
  }
  return lines.join('\n');
}

/** The foot of the "bring it to your church" card: a contact line when there is an address to write to. */
function churchCard(options: FrontPageOptions): string {
  const t = (key: FrontKey): string => text(options.locale, key, options);
  if (options.contactEmail === null) return `<a class="btn btn-cta btn-full" href="${teamHref(options)}">${t('church.card.teamSignIn')}</a>`;
  const email = escapeHtml(options.contactEmail);
  return [
    `<p class="card-contact">${t('church.card.contact')} <a class="card-link" href="mailto:${email}">${email}</a></p>`,
    `<a class="btn btn-cta btn-full" href="mailto:${email}">${t('church.card.write')}</a>`,
    `<p class="card-sub">${t('church.card.already')} <a class="card-link" href="${teamHref(options)}">${t('church.card.signIn')}</a></p>`,
  ].join('\n');
}

/** Every `{{t:key}}` the template asks for, so a test can hold it against the catalog. */
export function templateKeys(template: string): string[] {
  return [...template.matchAll(/\{\{t:([^}]+)\}\}/g)].map((match) => match[1] ?? '');
}

export function renderFrontPage(template: string, options: FrontPageOptions): string {
  const strings = FRONT_CATALOG[options.locale];
  const named: Record<string, string> = {
    lang: options.locale,
    ogLocale: OG_LOCALE[options.locale],
    base: escapeHtml(options.baseUrl),
    url: `${escapeHtml(options.baseUrl)}/?lang=${options.locale}`,
    alternates: alternates(options),
    languageSwitch: languageSwitch(options),
    churchCard: churchCard(options),
    teamUrl: teamHref(options),
  };
  return template
    .replace(/\{\{t:([^}]+)\}\}/g, (whole, key: string) => (key in strings ? text(options.locale, key as FrontKey, options) : whole))
    .replace(/\{\{([a-zA-Z]+)\}\}/g, (whole, name: string) => named[name] ?? whole);
}
