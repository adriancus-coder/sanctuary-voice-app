/**
 * The app bar across the top of every signed-in team page, from 68rem up:
 * the brand mark and name, the pages that exist with the current one marked,
 * the interface language, the account's initial and "Ieși din cont".
 *
 * Below 68rem it is not shown and each page keeps the small top row it always
 * had, so nothing changes on a phone or a tablet.
 */
import type { JSX } from 'preact';
import { BrandMark, Button } from '../ui/index.ts';
import type { Account } from './api.ts';
import { LanguageSwitch } from './TeamApp.tsx';
import { t } from './i18n.ts';

export type TeamPage = 'translate' | 'team' | 'glossary' | 'settings';

export function TeamBar({ account, current, onSignOut }: { account: Account; current: TeamPage; onSignOut: () => void }): JSX.Element {
  const pages: readonly { page: TeamPage; href: string; label: string }[] = [
    { page: 'translate', href: '/team', label: t('nav.translate') },
    { page: 'team', href: '/team/members', label: t('nav.team') },
    { page: 'glossary', href: '/team/glossary', label: t('glossary.title') },
    { page: 'settings', href: '/team/settings', label: t('app.settings') },
  ];
  const name = account.displayName.trim() !== '' ? account.displayName.trim() : account.email;
  const initial = Array.from(name)[0]?.toLocaleUpperCase() ?? '';
  return (
    <header class="tm-appbar">
      <div class="tm-appbar__inner">
        <a class="tm-appbar__brand" href="/team">
          <BrandMark size={32} />
          <span>{t('app.name')}</span>
        </a>
        <nav class="tm-appbar__nav" aria-label={t('nav.label')}>
          {pages.map((p) => (
            <a key={p.page} href={p.href} class={p.page === current ? 'tm-appbar__link is-current' : 'tm-appbar__link'} aria-current={p.page === current ? 'page' : undefined}>
              {p.label}
            </a>
          ))}
        </nav>
        <LanguageSwitch />
        <span class="tm-appbar__account" role="img" aria-label={name} title={name}>
          {initial}
        </span>
        <Button variant="ghost" icon="sign-out" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>
    </header>
  );
}
