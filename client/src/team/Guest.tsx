/**
 * What a guest (Oaspete) sees: someone who joined through the church account
 * and has no role yet (ROLE-GUEST). They may look, not change anything: the
 * service's state (running or not, the languages, how many listen), the
 * church's address and QR, the glossary read only, and the listener page to
 * listen like anyone else. No microphone, no live session, no listener
 * details, no settings. The server refuses every action a guest might still
 * try; this page simply does not offer them.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Banner, Card } from '../ui/index.ts';
import { api, type Account, type EventLanguage, type ServiceSnapshot } from './api.ts';
import { LanguageSwitch } from './TeamApp.tsx';
import { ParticipantLinkCard } from './ParticipantLink.tsx';
import { durationText, t, tCount } from './i18n.ts';
import { teamHref } from './base.ts';

/** How often the guest page reads the state again (it has no live channel). */
const REFRESH_MS = 10_000;

/** "You are a guest; ask a church admin for a role." */
export function GuestLine(): JSX.Element {
  return (
    <div class="tm-guestline">
      <Banner tone="neutral" icon="info">
        <p>{t('guest.line')}</p>
      </Banner>
    </div>
  );
}

export function GuestHome({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const [state, setState] = useState<ServiceSnapshot | null>(null);
  const [listeners, setListeners] = useState(0);
  const [languages, setLanguages] = useState<readonly EventLanguage[]>([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const read = (): void => {
      void api
        .state()
        .then((r) => {
          setState(r.state);
          setListeners(r.listeners ?? 0);
          setNow(Date.now());
        })
        .catch(() => undefined);
    };
    read();
    void api
      .languages()
      .then((r) => {
        setLanguages(r.languages);
      })
      .catch(() => undefined);
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const churchName = account.church?.name ?? t('app.name');
  const running = state?.running === true;
  const listenUrl = account.church ? `/${account.church.slug}` : null;

  return (
    <main class="tm tm--stage">
      <div class="tm-top">
        <span class="tm-top__app">{t('app.name')}</span>
        <LanguageSwitch />
        <a class="tm-link" href={teamHref('/team/glossary')}>
          {t('glossary.title')}
        </a>
        <button type="button" class="tm-link" onClick={onSignOut}>
          {t('app.signOut')}
        </button>
      </div>
      <header class="tm-head">
        <div>
          <h1 class="tm-title">{churchName}</h1>
          <p class="tm-sub">{t('role.guest')}</p>
        </div>
      </header>

      <GuestLine />

      <Card title={t('guest.stateTitle')} icon="signal">
        <p class={running ? 'tm-status is-ok' : 'tm-muted'} role="status">
          {state === null ? t('app.loading') : running ? t('state.running', { duration: durationText(state.startedAtMs, now) }) : t('state.stopped')}
        </p>
        {running ? <p class="tm-gap-top">{tCount('listeners', listeners)}</p> : null}
        {languages.length > 0 ? (
          <>
            <p class="tm-muted tm-small tm-gap-top">{t('guest.languages')}</p>
            <ul class="tm-guest__langs">
              {languages.map((l) => (
                <li key={l.code} class="tm-guest__lang">
                  {l.displayName}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {listenUrl !== null ? (
          <p class="tm-gap-top">
            <a class="tm-link" href={listenUrl} target="_blank" rel="noopener">
              {t('guest.listen')}
            </a>
          </p>
        ) : null}
      </Card>

      <ParticipantLinkCard />
    </main>
  );
}
