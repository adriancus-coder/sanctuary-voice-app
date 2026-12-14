/**
 * The team's settings page (light world, one narrow column): what is set once
 * and then left alone: the speaker's language, the listener limit and blocked
 * phones, the line-out links for the mixer and the connection to
 * the worship app, the person's own sign-in, and the way to the team page.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Switch } from '../ui/index.ts';
import { api, type Account } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { LanguageSwitch } from './TeamApp.tsx';
import { TeamBar } from './TeamBar.tsx';
import { WorshipSettings } from './Worship.tsx';
import { LineOutLinks } from './LineOutLinks.tsx';
import { YourSignIn } from './YourSignIn.tsx';
import { ListenerRules } from './ListenerRules.tsx';
import { SpeakerLanguages } from './SpeakerLanguages.tsx';
import { t } from './i18n.ts';
import { showFlags } from './flags.ts';

export function Settings({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  return (
    <>
    <TeamBar account={account} current="settings" onSignOut={onSignOut} />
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
      <SpeakerLanguages owner={account.role === 'owner'} />
      <ListeningSettings account={account} />
      <ListenerRules account={account} place="settings" />
      <Card title={t('settings.glossary')} icon="book" id="glossary">
        <p class="tm-muted">{t('settings.glossaryNote')}</p>
        <div class="tm-gap-top">
          <a class="sv-btn sv-btn--outline sv-btn--md" href="/team/glossary">
            {t('settings.glossaryOpen')}
          </a>
        </div>
      </Card>
      <LineOutLinks account={account} />
      <WorshipSettings account={account} />
      <YourSignIn />
      <Card title={t('settings.team')} icon="users" id="team">
        <p class="tm-muted">{t('settings.teamNote')}</p>
        <div class="tm-gap-top">
          <a class="sv-btn sv-btn--outline sv-btn--md" href="/team/members">
            {t('settings.teamOpen')}
          </a>
        </div>
      </Card>
    </main>
    </>
  );
}

/**
 * "Cere căști pentru ascultare". On unless the church turns it off. Only the
 * installed app can tell whether headphones are connected, so the hint says
 * plainly where the rule applies.
 */
function ListeningSettings({ account }: { account: Account }): JSX.Element {
  const [required, setRequired] = useState<boolean | null>(null);
  const [flags, setFlags] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const owner = account.role === 'owner';

  useEffect(() => {
    api
      .settings()
      .then((r) => {
        setRequired(r.settings.requireHeadphones);
        setFlags(r.settings.showFlags !== false);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);

  function changeFlags(next: boolean): void {
    const before = flags;
    setFlags(next);
    setError(null);
    api
      .setShowFlags(next)
      .then((r) => {
        setFlags(r.settings.showFlags !== false);
        // The cards on this page that show languages follow at once.
        showFlags.value = r.settings.showFlags !== false;
      })
      .catch((err: unknown) => {
        setFlags(before);
        setError(errorText(err));
      });
  }

  function change(next: boolean): void {
    const before = required;
    setRequired(next);
    setError(null);
    api
      .setRequireHeadphones(next)
      .then((r) => {
        setRequired(r.settings.requireHeadphones);
      })
      .catch((err: unknown) => {
        setRequired(before);
        setError(errorText(err));
      });
  }

  return (
    <Card title={t('settings.listening')} icon="headphones" id="listening">
      <Switch
        label={t('settings.requireHeadphones')}
        hint={t('settings.requireHeadphonesHint')}
        checked={required ?? true}
        disabled={!owner || required === null}
        onChange={change}
      />
      <Switch label={t('settings.showFlags')} hint={t('settings.showFlagsHint')} checked={flags ?? true} disabled={!owner || flags === null} onChange={changeFlags} />
      {!owner ? <p class="tm-muted tm-gap-top">{t('settings.ownerOnly')}</p> : null}
      {error !== null ? (
        <p class="tm-error tm-gap-top" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
