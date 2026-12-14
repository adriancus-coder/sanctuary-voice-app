/**
 * The operator's panel: screen 5 before the service (microphone, languages,
 * Start, permanent QR) and screen 6 while it runs (signals, cards, listeners).
 * State and the roster arrive on the app's own realtime channel; the microphone
 * goes to the audio room from this browser.
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { BrandMark, Button } from '../ui/index.ts';
import { RealtimeClient } from '../listener/realtime.ts';
import { api, type Account, type EventLanguage, type ListenerInfo, type ServiceSnapshot } from './api.ts';
import { Before } from './Before.tsx';
import { Live } from './Live.tsx';
import { OperatorMic } from './mic.ts';
import { StatusBar } from './StatusBar.tsx';
import { LanguageSwitch, errorText } from './TeamApp.tsx';
import { TeamBar } from './TeamBar.tsx';
import { useWide } from './useWide.ts';
import { t, tCount } from './i18n.ts';

function durationText(startedAtMs: number | null, now: number): string {
  const minutes = startedAtMs === null ? 0 : Math.floor(Math.max(0, now - startedAtMs) / 60_000);
  return minutes < 1 ? t('duration.underMinute') : tCount('minutes', minutes);
}

export function Operator({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const [service, setService] = useState<ServiceSnapshot | null>(null);
  const [roster, setRoster] = useState<readonly ListenerInfo[]>([]);
  const [languages, setLanguages] = useState<readonly EventLanguage[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The realtime channel is down: what is on screen may be stale (audit H6). */
  const [linkLost, setLinkLost] = useState(false);
  const [now, setNow] = useState(Date.now());
  const mic = useMemo(() => new OperatorMic(), []);
  const wide = useWide();
  const slug = account.church?.slug ?? '';
  const running = service?.running === true;
  const micReady = mic.permission.value === 'granted';

  useEffect(() => {
    void api
      .state()
      .then((r) => {
        setService(r.state);
      })
      .catch(() => undefined);
    void api
      .languages()
      .then((r) => {
        setLanguages(r.languages);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const client = new RealtimeClient(`/api/live/ws?church=${encodeURIComponent(slug)}&role=operator`, {
      onMessage(message) {
        if (message.t === 'state') setService(message.service);
        else if (message.t === 'listeners') setRoster(message.listeners);
        // Someone on the team added a language: show the same list here.
        else if (message.t === 'languages') {
          void api
            .languages()
            .then((r) => {
              setLanguages(r.languages);
            })
            .catch(() => undefined);
        }
      },
      onConnectedChange(connected) {
        setLinkLost(!connected);
      },
    });
    client.start();
    return () => {
      client.close();
    };
  }, [slug]);

  // The microphone: resume the meter after a reload if it was on before, and let go of it on leaving.
  useEffect(() => {
    if (OperatorMic.wasEnabled()) void mic.enable();
    return () => {
      mic.dispose();
    };
  }, [mic]);

  // While the service runs, this browser sends its microphone (also after a reload mid-service).
  useEffect(() => {
    if (running && micReady && mic.sending.peek() === 'idle') void mic.publish();
    if (!running && mic.sending.peek() !== 'idle') void mic.unpublish();
  }, [running, micReady, mic]);

  // Keep "running for N minutes" current, and the screen awake during a service.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 15_000);
    let lock: WakeLockSentinel | null = null;
    const hold = (): void => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      void navigator.wakeLock
        .request('screen')
        .then((sentinel) => {
          lock = sentinel;
        })
        .catch(() => undefined);
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => undefined);
    };
  }, [running]);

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
      setNow(Date.now());
      setService(r.state);
    });
  };
  const stop = (): void => {
    guard(async () => {
      const r = await api.stop();
      setService(r.state);
      setConfirmStop(false);
    });
  };
  const saveLanguages = (codes: readonly string[]): void => {
    guard(async () => {
      const r = await api.setLanguages(codes);
      setLanguages(r.languages);
    });
  };

  const addLanguage = (code: string): void => {
    guard(async () => {
      const r = await api.addLanguage(code);
      setLanguages(r.languages);
    });
  };

  const churchName = account.church?.name ?? t('app.name');

  return (
    <>
    <TeamBar account={account} current="translate" onSignOut={onSignOut} />
    <main class={running ? 'tm tm--wide' : 'tm tm--stage'}>
      <div class="tm-top">
        <span class="tm-top__app">
          <BrandMark size={28} />
          {t('app.name')}
        </span>
        <LanguageSwitch />
        <a class="tm-link" href="/team/settings">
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
        </>
      )}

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
        <Live account={account} service={service} roster={roster} languages={languages} mic={mic} busy={busy} onAddLanguage={addLanguage} />
      ) : (
        <Before account={account} languages={languages} mic={mic} starting={busy} churchName={churchName} wide={wide} onStart={start} onLanguages={saveLanguages} />
      )}
    </main>
    </>
  );
}
