/**
 * The team's settings page (light world): what is set once and then left
 * alone: the speaker's language, the listener limit and blocked phones, what the
 * live translation uses, the
 * line-out links for the mixer and the connection to the worship app, the
 * person's own sign-in, and the way to the team page.
 *
 * One narrow column on a phone. From 68rem: the hero panel as the heading, a
 * list of the sections that stays in view, and the section cards in two
 * columns balanced in height. Each card keeps its anchor id.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Switch } from '../ui/index.ts';
import { api, type Account } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { LanguageSwitch } from './TeamApp.tsx';
import { WorshipSettings } from './Worship.tsx';
import { LineOutLinks } from './LineOutLinks.tsx';
import { UsageCard } from './UsageCard.tsx';
import { YourSignIn } from './YourSignIn.tsx';
import { ListenerRules } from './ListenerRules.tsx';
import { SpeakerLanguages } from './SpeakerLanguages.tsx';
import { t } from './i18n.ts';
import { showFlags } from './flags.ts';
import { Hero } from './Hero.tsx';
import { SectionNav, type PageSection } from './SectionNav.tsx';
import { useWide } from './useWide.ts';
import { teamHref } from './base.ts';

export function Settings({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const wide = useWide();
  // One entry per card below, in the page's order, each named as its card is.
  const sections: readonly PageSection[] = [
    { id: 'speaker', label: t('speaker.title'), icon: 'voice' },
    { id: 'listening', label: t('settings.listening'), icon: 'headphones' },
    { id: 'listeners', label: t('limit.title'), icon: 'users' },
    { id: 'usage', label: t('consum.title'), icon: 'signal' },
    { id: 'glossary', label: t('settings.glossary'), icon: 'book' },
    { id: 'line-out', label: t('lineout.links'), icon: 'volume' },
    { id: 'worship', label: t('worship.title'), icon: 'link' },
    { id: 'sign-in', label: t('access.title'), icon: 'key' },
    { id: 'team', label: t('settings.team'), icon: 'users' },
  ];
  return (
    <>
    <main class="tm tm--stage">
      <div class="tm-top">
        <a class="tm-link tm-top__back" href={teamHref('/team')}>
          {t('settings.back')}
        </a>
        <LanguageSwitch />
        <Button variant="ghost" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>
      {wide ? (
        <Hero title={t('settings.title')} sub={account.church?.name} />
      ) : (
        <header class="tm-head">
          <div>
            <h1 class="tm-title">{t('settings.title')}</h1>
            {account.church ? <p class="tm-sub">{account.church.name}</p> : null}
          </div>
        </header>
      )}
      <div class="tm-settings">
      {wide ? <SectionNav label={t('settings.sections')} sections={sections} /> : null}
      <div class="tm-settings__cards">
        <Item>
          <SpeakerLanguages owner={account.role === 'owner'} />
        </Item>
        <Item>
          <ListeningSettings account={account} />
        </Item>
        <Item>
          <ListenerRules account={account} place="settings" />
        </Item>
        <Item>
          <UsageCard account={account} />
        </Item>
        <Item>
          <Card title={t('settings.glossary')} icon="book" id="glossary">
            <p class="tm-muted">{t('settings.glossaryNote')}</p>
            <div class="tm-gap-top">
              <a class="sv-btn sv-btn--outline sv-btn--md" href={teamHref('/team/glossary')}>
                {t('settings.glossaryOpen')}
              </a>
            </div>
          </Card>
        </Item>
        {/* An address and three actions per language: this one wants the full width. */}
        <Item wide>
          <LineOutLinks account={account} />
        </Item>
        <Item>
          <WorshipSettings account={account} />
        </Item>
        <Item>
          <YourSignIn />
        </Item>
        <Item>
          <Card title={t('settings.team')} icon="users" id="team">
            <p class="tm-muted">{t('settings.teamNote')}</p>
            <div class="tm-gap-top">
              <a class="sv-btn sv-btn--outline sv-btn--md" href={teamHref('/team/members')}>
                {t('settings.teamOpen')}
              </a>
            </div>
          </Card>
        </Item>
      </div>
      </div>
    </main>
    </>
  );
}

/**
 * One section card's place in the page. On a desktop it is the piece the two
 * columns are made of: it is never split between them, it carries the space
 * under its card, and `wide` makes it span both. Below 68rem it is no box.
 */
function Item({ wide = false, children }: { wide?: boolean; children: ComponentChildren }): JSX.Element {
  return <div class={wide ? 'tm-settings__item tm-settings__item--wide' : 'tm-settings__item'}>{children}</div>;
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
