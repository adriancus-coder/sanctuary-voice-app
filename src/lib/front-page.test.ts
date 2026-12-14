import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRONT_CATALOG, FRONT_LOCALES, type FrontKey } from '../i18n/front-catalog.ts';
import { escapeHtml, pickFrontLocale, renderFrontPage, templateKeys } from './front-page.ts';

const template = readFileSync(new URL('../../client/front.html', import.meta.url), 'utf8');
const BASE = 'https://sanctuaryvoice.com';

describe('pickFrontLocale', () => {
  it('takes the language asked for in the address first', () => {
    assert.equal(pickFrontLocale('ru', 'nb-NO,nb;q=0.9'), 'ru');
    assert.equal(pickFrontLocale('nb', undefined), 'nb');
  });

  it('ignores a language the page does not have', () => {
    assert.equal(pickFrontLocale('de', 'ro'), 'ro');
    assert.equal(pickFrontLocale('', 'ro'), 'ro');
  });

  it("follows the browser's languages in their order of preference", () => {
    assert.equal(pickFrontLocale(undefined, 'ro-RO,ro;q=0.9,en;q=0.8'), 'ro');
    assert.equal(pickFrontLocale(undefined, 'de-DE,de;q=0.9,ru;q=0.8,en;q=0.7'), 'ru');
    assert.equal(pickFrontLocale(undefined, 'en;q=0.5, nb;q=0.9'), 'nb');
    assert.equal(pickFrontLocale(undefined, 'ro;q=0, en'), 'en');
  });

  it('reads every Norwegian tag, and Moldovan, as the language it is', () => {
    for (const tag of ['nb', 'nb-NO', 'no', 'no-NO', 'nn-NO']) assert.equal(pickFrontLocale(undefined, tag), 'nb', tag);
    assert.equal(pickFrontLocale(undefined, 'ro-MD'), 'ro');
    assert.equal(pickFrontLocale(undefined, 'mo'), 'ro');
  });

  it('falls back to English', () => {
    assert.equal(pickFrontLocale(undefined, undefined), 'en');
    assert.equal(pickFrontLocale(undefined, 'de-DE,fr;q=0.8'), 'en');
    assert.equal(pickFrontLocale(undefined, '*'), 'en');
  });
});

describe('the front page template', () => {
  it('asks only for strings the catalog has, and uses all of them', () => {
    const known = new Set(Object.keys(FRONT_CATALOG.en));
    const asked = new Set(templateKeys(template));
    for (const key of asked) assert.ok(known.has(key), `the template asks for "${key}"`);
    // These are placed by the renderer (the switch and the church card), not by the template.
    const placed: FrontKey[] = ['nav.language', 'church.card.contact', 'church.card.write', 'church.card.already', 'church.card.signIn', 'church.card.teamSignIn'];
    for (const key of known) assert.ok(asked.has(key) || placed.includes(key as FrontKey), `"${key}" is used nowhere`);
  });

  it('fills every placeholder in each language', () => {
    for (const locale of FRONT_LOCALES) {
      for (const contactEmail of [null, 'hello@example.org']) {
        const html = renderFrontPage(template, { locale, baseUrl: BASE, contactEmail });
        assert.doesNotMatch(html, /\{\{|\}\}/, `${locale} keeps a placeholder`);
        assert.doesNotMatch(html, /\{host\}|\{email\}/, `${locale} keeps a value unfilled`);
        assert.match(html, new RegExp(`<html lang="${locale}">`));
        assert.ok(html.includes(`<title>${escapeHtml(FRONT_CATALOG[locale]['meta.title'])}</title>`), `${locale} title`);
        assert.ok(html.includes(escapeHtml(FRONT_CATALOG[locale]['hero.title'])), `${locale} heading`);
      }
    }
  });

  it('carries the description and the social preview in the language of the page', () => {
    const html = renderFrontPage(template, { locale: 'nb', baseUrl: BASE, contactEmail: null });
    const description = escapeHtml(FRONT_CATALOG.nb['meta.description']);
    assert.ok(html.includes(`<meta name="description" content="${description}"`));
    assert.ok(html.includes(`<meta property="og:description" content="${description}"`));
    assert.ok(html.includes(`<meta name="twitter:description" content="${description}"`));
    assert.match(html, /<meta property="og:locale" content="nb_NO"/);
    assert.match(html, /<meta property="og:url" content="https:\/\/sanctuaryvoice\.com\/\?lang=nb"/);
    assert.match(html, /<meta property="og:image" content="https:\/\/sanctuaryvoice\.com\/social\/preview\.jpg"/);
    for (const other of ['ro_RO', 'en_GB', 'ru_RU']) assert.ok(html.includes(`<meta property="og:locale:alternate" content="${other}">`), other);
    for (const locale of FRONT_LOCALES) assert.ok(html.includes(`<link rel="alternate" hreflang="${locale}" href="${BASE}/?lang=${locale}">`), locale);
    assert.ok(html.includes(`<link rel="alternate" hreflang="x-default" href="${BASE}/">`));
  });

  it('shows a switch with the four languages and marks the current one', () => {
    const html = renderFrontPage(template, { locale: 'ru', baseUrl: BASE, contactEmail: null });
    for (const locale of FRONT_LOCALES) assert.ok(html.includes(`href="/?lang=${locale}" hreflang="${locale}"`), locale);
    assert.equal(html.match(/aria-current="true"/g)?.length, 1);
    assert.match(html, /data-lang="ru" aria-label="Русский" title="Русский" aria-current="true"/);
  });

  it('puts the site in the hint under the church-address field', () => {
    const html = renderFrontPage(template, { locale: 'en', baseUrl: 'https://dev.sanctuaryvoice.com', contactEmail: null });
    assert.match(html, /dev\.sanctuaryvoice\.com\/your-church/);
  });

  it('shows a contact line when there is an address to write to, and the team sign-in when there is none', () => {
    const withContact = renderFrontPage(template, { locale: 'en', baseUrl: BASE, contactEmail: 'hello@example.org' });
    assert.equal(withContact.match(/href="mailto:hello@example\.org"/g)?.length, 2);
    assert.match(withContact, /Already on a team\? <a class="card-link" href="\/team">Sign in<\/a>/);
    const without = renderFrontPage(template, { locale: 'en', baseUrl: BASE, contactEmail: null });
    assert.doesNotMatch(without, /mailto:/);
    assert.match(without, /<a class="btn btn-cta btn-full" href="\/team">Team sign-in<\/a>/);
  });

  it('escapes what it is given', () => {
    const html = renderFrontPage('<p>{{t:hero.ctaJoin}}</p>{{churchCard}}', { locale: 'en', baseUrl: BASE, contactEmail: 'a"><b>@example.org' });
    assert.ok(html.includes('I&#39;m at a service'));
    assert.doesNotMatch(html, /<b>@/);
  });

  it('links only to places the new app has', () => {
    const html = renderFrontPage(template, { locale: 'en', baseUrl: BASE, contactEmail: null });
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1] ?? '');
    const allowed = /^(\/|\/team|\/\?lang=(ro|nb|en|ru)|#(how|features|languages|songs|churches|join))$/;
    for (const link of links) assert.match(link, allowed, link);
    for (const id of ['how', 'features', 'languages', 'songs', 'churches', 'join']) assert.match(html, new RegExp(`id="${id}"`), id);
    assert.doesNotMatch(html, /\/admin|\/demo-|Admin login|fonts\.googleapis|fonts\.gstatic/);
  });

  it('sends the installed app to the church the listener app remembered, under the same key', () => {
    const device = readFileSync(new URL('../../client/src/listener/device.ts', import.meta.url), 'utf8');
    const key = /const LAST_CHURCH = '([^']+)'/.exec(device)?.[1];
    assert.ok(key !== undefined, 'the listener app names its key');
    assert.ok(template.includes(`localStorage.getItem('${key}')`), 'the front page reads that key');
    assert.match(template, /location\.replace\(church \? '\/' \+ encodeURIComponent\(church\) : '\/listen'\)/);
  });
});
