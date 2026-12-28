/**
 * The operator's panel: screen 5 before the service (microphone, languages,
 * Start, permanent QR) and screen 6 while it runs (signals, cards, listeners).
 * It shows the team app's live session (live-session.ts): the state, the
 * roster, the languages and the microphone live there, so they keep running
 * while another tab is open. Stopping the service is only here.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Banner, BrandMark, Button } from '../ui/index.ts';
import { api, type Account, type Newcomer, type RoleKept } from './api.ts';
import { CreditsNotice } from './CreditsNotice.tsx';
import { Before } from './Before.tsx';
import { Live } from './Live.tsx';
import { LiveStatusCard } from './LiveStatusCard.tsx';
import type { LiveSession } from './live-session.ts';
import type { OperatorMic } from './mic.ts';
import { StatusBar } from './StatusBar.tsx';
import { LanguageSwitch, errorText } from './TeamApp.tsx';
import { useEngineUsage } from './useEngineUsage.ts';
import { useWide } from './useWide.ts';
import { songsSpentUntil, useBridge } from './Worship.tsx';
import { durationText, t } from './i18n.ts';
import { teamHref } from './base.ts';

export function Operator({ account, session, onSignOut }: { account: Account; session: LiveSession<OperatorMic>; onSignOut: () => void }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wide = useWide();
  // All of these belong to the session, which outlives this screen: leaving the tab stops none of them.
  const { mic } = session;
  const service = session.service.value;
  const roster = session.roster.value;
  const languages = session.languages.value;
  const linkLost = session.linkLost.value;
  const now = session.now.value;
  const running = service?.running === true;
  // The worship app and its songs: the Songs card shows them, and the status bar a spent daily limit.
  const bridge = useBridge(running).view;
  const usage = useEngineUsage(running);

  const guard = (work: () => Promise<void>): void => {
    setBusy(true);
    setError(null);
    void work()
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const start = (): void => {
    guard(async () => {
      const r = await api.start();
      session.setService(r.state);
    });
  };
  const stop = (): void => {
    guard(async () => {
      const r = await api.stop();
      session.setService(r.state);
      setConfirmStop(false);
    });
  };
  const saveLanguages = (codes: readonly string[]): void => {
    guard(async () => {
      const r = await api.setLanguages(codes);
      session.setLanguages(r.languages);
    });
  };

  const addLanguage = (code: string): void => {
    guard(async () => {
      const r = await api.addLanguage(code);
      session.setLanguages(r.languages);
    });
  };

  const churchName = account.church?.name ?? t('app.name');
  const { newcomers, roleKept, accountUrl } = useNewcomers(account);

  return (
    <>
    <main class={running ? 'tm tm--wide' : 'tm tm--stage'}>
      <div class="tm-top">
        <span class="tm-top__app">
          <BrandMark size={28} />
          {t('app.name')}
        </span>
        <LanguageSwitch />
        <a class="tm-link" href={teamHref('/team/settings')}>
          {t('app.settings')}
        </a>
        <Button variant="ghost" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>

      {running ? (
        <StatusBar
          service={service}
          languages={languages}
          listeners={roster.filter((p) => p.role === 'listener')}
          mic={mic}
          linkLost={linkLost}
          songsSpentUntil={songsSpentUntil(bridge)}
          usageWarning={usage?.warning ?? null}
          duration={durationText(service.startedAtMs, now)}
          churchName={churchName}
          actions={
            confirmStop ? (
              <div class="tm-stop" role="group" aria-label={t('stop.confirm')}>
                <p class="tm-stop__ask">{t('stop.confirm')}</p>
                <Button variant="danger" onClick={stop} disabled={busy}>
                  {t('stop.yes')}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setConfirmStop(false);
                  }}
                >
                  {t('stop.no')}
                </Button>
              </div>
            ) : (
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmStop(true);
                }}
              >
                {t('stop.action')}
              </Button>
            )
          }
        />
      ) : (
        <>
          {/* On a desktop the church's name and the state are the hero panel's. */}
          {wide ? null : (
            <header class="tm-head">
              <div>
                <h1 class="tm-title">{churchName}</h1>
                <p class="tm-sub">{t('state.stopped')}</p>
              </div>
            </header>
          )}
          {linkLost ? (
            <p class="tm-error tm-linklost" role="alert">
              {t('link.lost')}
            </p>
          ) : null}
          {roleKept.length > 0 ? (
            <div class="tm-newcomers">
              <Banner tone="warning" icon="users" title={t('roleKept.title')} role="alert">
                <p>{t('roleKept.text', { names: roleKept.map((m) => m.displayName).join(', ') })}</p>
                {accountUrl !== null ? (
                  <a class="tm-link" href={accountUrl} target="_blank" rel="noopener">
                    {t('team.roleInAccount')}
                  </a>
                ) : null}
              </Banner>
            </div>
          ) : null}
          {newcomers.length > 0 ? (
            <div class="tm-newcomers">
              <Banner tone="accent" icon="users">
                <p>{t('newcomers.live', { names: newcomers.map((m) => m.displayName).join(', ') })}</p>
                <a class="tm-link" href={teamHref('/team/members')}>
                  {t('newcomers.open')}
                </a>
              </Banner>
            </div>
          ) : null}
        </>
      )}

      {running ? (
        <CreditsNotice
          service={service}
          onState={(s) => {
            session.setService(s);
          }}
        />
      ) : null}

      {error !== null ? (
        <p class="tm-error" role="alert">
          {error}
        </p>
      ) : null}

      {service === null ? (
        <p class="tm-muted" aria-busy="true">
          {t('app.loading')}
        </p>
      ) : running ? (
        <Live account={account} service={service} roster={roster} languages={languages} mic={mic} busy={busy} bridge={bridge} onAddLanguage={addLanguage} status={<LiveStatusCard session={session} churchName={churchName} />} />
      ) : (
        <Before account={account} languages={languages} mic={mic} starting={busy} churchName={churchName} wide={wide} onStart={start} onLanguages={saveLanguages} />
      )}
    </main>
    </>
  );
}

/**
 * For an owner: people who joined through the church account and no owner has looked at yet,
 * and (ROLES-SIMPLE) owners kept as owner so the church is not left without one (shown before the service).
 */
function useNewcomers(account: Account): { newcomers: readonly Newcomer[]; roleKept: readonly RoleKept[]; accountUrl: string | null } {
  const [state, setState] = useState<{ newcomers: readonly Newcomer[]; roleKept: readonly RoleKept[]; accountUrl: string | null }>({ newcomers: [], roleKept: [], accountUrl: null });
  useEffect(() => {
    if (account.role !== 'owner') return;
    void api
      .newcomers()
      .then((r) => {
        setState({ newcomers: r.newcomers, roleKept: r.roleKept ?? [], accountUrl: r.accountUrl ?? null });
      })
      .catch(() => undefined);
  }, [account.id, account.role]);
  return state;
}
