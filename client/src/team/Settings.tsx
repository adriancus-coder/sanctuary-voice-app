/**
 * The team's settings page (light world, one narrow column): what is set once
 * and then left alone: the line-out links for the mixer and the connection to
 * the worship app, the person's own sign-in, and the way to the team page.
 */
import type { JSX } from 'preact';
import { Button, Card } from '../ui/index.ts';
import type { Account } from './api.ts';
import { LanguageSwitch } from './TeamApp.tsx';
import { WorshipSettings } from './Worship.tsx';
import { LineOutLinks } from './LineOutLinks.tsx';
import { YourSignIn } from './YourSignIn.tsx';
import { t } from './i18n.ts';

export function Settings({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  return (
    <main class="tm tm--narrow">
      <div class="tm-top">
        <a class="tm-link tm-top__back" href="/team">
          {t('settings.back')}
        </a>
        <LanguageSwitch />
        <Button variant="ghost" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>
      <header class="tm-head">
        <div>
          <h1 class="tm-title">{t('settings.title')}</h1>
          {account.church ? <p class="tm-sub">{account.church.name}</p> : null}
        </div>
      </header>
      <LineOutLinks account={account} />
      <WorshipSettings account={account} />
      <YourSignIn />
      <Card title={t('settings.team')} id="team">
        <p class="tm-muted">{t('settings.teamNote')}</p>
        <div class="tm-gap-top">
          <a class="sv-btn sv-btn--outline sv-btn--md" href="/team/members">
            {t('settings.teamOpen')}
          </a>
        </div>
      </Card>
    </main>
  );
}
