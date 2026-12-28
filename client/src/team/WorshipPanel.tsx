/**
 * WORSHIP-TRANSLATE-PANEL: the live translation, compact, inside the worship
 * app's operator screen (framed there, same tab). The person never opens
 * Sanctuary Voice: the worship app's server asks this server for a one-time
 * code (routes/worship-panel.ts), and this page trades it for a team session.
 *
 * It is the Live screen's own engine, not a second one: the same live session
 * (live-session.ts: realtime channel, state, roster, languages, screen kept
 * awake, one sending tab per browser) and the same microphone (mic.ts: device,
 * level, sending to the church's room, reconnecting by itself). So Start, Stop
 * and the state are the ones every Live screen of the church shows, and one Stop
 * stops it for all of them.
 *
 * The service runs on the server: when this frame reloads or loses its
 * connection, listeners keep the translation and the microphone comes back by
 * itself. The worship page asks "Oprești și traducerea?" before it leaves live,
 * so this page does not ask the browser's own leave question.
 */
import './team.css';
import './worship-panel.css';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Button, Icon, LevelMeter } from '../ui/index.ts';
import { api, type Account, type DemoStatus } from './api.ts';
import type { LiveSession } from './live-session.ts';
import type { OperatorMic } from './mic.ts';
import { CreditsNotice } from './CreditsNotice.tsx';
import { ParticipantLinkCard } from './ParticipantLink.tsx';
import { LiveStatusCard } from './LiveStatusCard.tsx';
import { createLiveSession } from './session-browser.ts';
import { errorText } from './TeamApp.tsx';
import { durationText, has, loadTeamStrings, stringsReady, t, tCount, TEAM_LANGS, type TeamLang } from './i18n.ts';
import { useEngineUsage } from './useEngineUsage.ts';
import { codeOf, isReconnecting, listenersByLanguage, parseParentMessage, stateMessage, type PanelMessage } from './worship-panel-link.ts';

type Opened = { readonly kind: 'opening' } | { readonly kind: 'closed'; readonly reason: string } | { readonly kind: 'open'; readonly account: Account; readonly parentOrigin: string };

function post(message: PanelMessage, origin: string | null): void {
  if (origin === null || window.parent === window) return;
  window.parent.postMessage(message, origin);
}

export function WorshipPanel(): JSX.Element {
  const [opened, setOpened] = useState<Opened>({ kind: 'opening' });

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const lang = params.get('lang');
    const wanted: TeamLang = lang !== null && (TEAM_LANGS as readonly string[]).includes(lang) ? (lang as TeamLang) : 'ro';
    void loadTeamStrings(wanted, { remember: false }).catch(() => undefined);
    const code = codeOf(location.search);
    // The code works once: it leaves the address at once (a reload of the worship page brings a new one).
    history.replaceState(null, '', location.pathname);
    if (code === null) {
      setOpened({ kind: 'closed', reason: 'panel_code' });
      return;
    }
    api
      .worshipPanelSession(code)
      .then((r) => {
        setOpened({ kind: 'open', account: r.account, parentOrigin: r.parentOrigin });
      })
      .catch((err: unknown) => {
        const reason = err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'error';
        setOpened({ kind: 'closed', reason });
      });
  }, []);

  if (!stringsReady.value) return <p class="wp-note">…</p>;
  if (opened.kind === 'opening') return <p class="wp-note">{t('app.loading')}</p>;
  if (opened.kind === 'closed') return <Closed reason={opened.reason} />;
  return <Panel account={opened.account} parentOrigin={opened.parentOrigin} />;
}

function Closed({ reason }: { reason: string }): JSX.Element {
  useEffect(() => {
    // Without a session the worship page has nothing to ask before leaving; it shows this note instead.
    const origin = document.referrer !== '' ? new URL(document.referrer).origin : null;
    post({ source: 'sv-panel', type: 'closed', reason }, origin);
    post(stateMessage({ running: false, mic: 'idle', reconnecting: false, height: document.documentElement.scrollHeight }), origin);
  }, [reason]);
  return <p class="wp-note wp-note--problem">{has(`error.${reason}`) ? t(`error.${reason}`) : t('panel.closed')}</p>;
}

function Panel({ account, parentOrigin }: { account: Account; parentOrigin: string }): JSX.Element {
  const slug = account.church?.slug ?? '';
  // Made once for this page: nothing here ever disposes it while the page lives.
  const session = useMemo(() => createLiveSession(slug, { askBeforeLeaving: false }), [slug]);
  useEffect(
    () => () => {
      session.dispose();
    },
    [session],
  );
  const demo = useDemo(session);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const service = session.service.value;
  const running = service?.running === true;
  const usageWarning = useEngineUsage(running)?.warning ?? null;
  const { mic } = session;
  const sending = mic.sending.value;
  const linkLost = session.linkLost.value;
  const reconnecting = isReconnecting(running, linkLost, sending);

  const stop = async (): Promise<void> => {
    const r = await api.stop();
    session.setService(r.state);
    setConfirmStop(false);
  };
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

  // The worship page's "Oprești și traducerea?" → Da.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const request = parseParentMessage(event.data, event.origin, parentOrigin, event.source === window.parent);
      if (request === null) return;
      void stop()
        .then(() => {
          post({ source: 'sv-panel', type: 'stopped', id: request.id, ok: true }, parentOrigin);
        })
        .catch(() => {
          post({ source: 'sv-panel', type: 'stopped', id: request.id, ok: false }, parentOrigin);
        });
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [parentOrigin]);

  // What the worship page needs: whether it runs (for its leave question) and how tall the frame is.
  useEffect(() => {
    const send = (): void => {
      post(stateMessage({ running, mic: sending, reconnecting, height: root.current?.getBoundingClientRect().height ?? 0 }), parentOrigin);
    };
    send();
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(send);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [running, sending, reconnecting, parentOrigin]);

  const limitReached = demo?.limitReached === true && !running;
  const status = service === null ? t('app.loading') : reconnecting ? t('panel.reconnecting') : running ? t('bar.live', { duration: durationText(service.startedAtMs, session.now.value) }) : limitReached ? t('panel.limit') : t('state.stopped');
  const tone = service === null ? 'idle' : reconnecting || limitReached ? 'problem' : running ? 'live' : 'idle';
  const counts = listenersByLanguage(session.roster.value);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);

  return (
    <div class="wp" ref={root}>
      <div class="wp-head">
        <h2 class="wp-title">
          <span class={`wp-dot is-${tone}`} aria-hidden="true" />
          <span class="wp-title__name">{t('panel.title')}</span>
        </h2>
        <p class={`wp-status is-${tone}`} role="status" aria-live="polite">
          {status}
          {running ? <span class="wp-status__count"> · {tCount('listeners', total)}</span> : null}
        </p>
        <div class="wp-actions">
          {service === null ? null : running ? (
            confirmStop ? (
              <div class="wp-confirm" role="group" aria-label={t('stop.confirm')}>
                <p class="wp-confirm__ask">{t('stop.confirm')}</p>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    guard(stop);
                  }}
                >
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
          ) : (
            <Button
              icon="play"
              disabled={busy || limitReached}
              onClick={() => {
                guard(async () => {
                  // The browser asks for the microphone on this tap, if it has not yet.
                  if (mic.permission.value !== 'granted') await mic.enable();
                  const r = await api.start();
                  session.setService(r.state);
                });
              }}
            >
              {t('start.action')}
            </Button>
          )}
        </div>
      </div>

      {error !== null ? (
        <p class="tm-error" role="alert">
          {error}
        </p>
      ) : null}
      {limitReached && demo.limitMinutes !== null ? <p class="wp-line is-problem">{t('demo.limitReached', { n: demo.limitMinutes })}</p> : null}

      {running ? (
        <CreditsNotice
          service={service}
          onState={(s) => {
            session.setService(s);
          }}
        />
      ) : null}

      {running && usageWarning?.reached === true ? <p class="wp-line is-problem">{t('bar.usage', { percent: usageWarning.percent, limit: usageWarning.minutes })}</p> : null}

      <PanelMic mic={mic} live={running} />

      <section class="wp-langs" aria-label={t('panel.languages')}>
        <h3 class="wp-subtitle">{t('panel.languages')}</h3>
        <ul class="wp-chips">
          {session.languages.value.map((l) => {
            const n = counts.get(l.code) ?? 0;
            return (
              <li key={l.code} class={n > 0 ? 'wp-chip is-heard' : 'wp-chip'}>
                <span>{l.displayName}</span>
                <span class="wp-chip__n" aria-label={tCount('listeners', n)}>
                  {n}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* LIVE-STATUS: the Live screen's own status card, not a second one. */}
      {running ? <LiveStatusCard session={session} churchName={account.church?.name ?? t('app.name')} framed={false} /> : null}

      <ParticipantLinkCard />
    </div>
  );
}

/** The microphone in one block: which one, its level, and what it is doing. */
function PanelMic({ mic, live }: { mic: OperatorMic; live: boolean }): JSX.Element {
  const permission = mic.permission.value;
  const sending = mic.sending.value;
  return (
    <section class="wp-mic" aria-label={t('mic.title')}>
      {permission === 'unknown' ? (
        <Button
          variant="secondary"
          icon="mic"
          onClick={() => {
            void mic.enable().then((ok) => {
              if (ok && live) void mic.publish();
            });
          }}
        >
          {t('mic.allow')}
        </Button>
      ) : null}
      {permission === 'blocked' ? (
        <p class="tm-error" role="alert">
          {t('mic.blocked')}
        </p>
      ) : null}
      {permission === 'none' ? <p class="tm-muted">{t('mic.none')}</p> : null}
      {permission === 'granted' ? (
        <>
          <label class="tm-select wp-select">
            <span class="tm-select__label">{t('mic.choose')}</span>
            <select
              value={mic.deviceId.value ?? ''}
              onChange={(e) => {
                void mic.select(e.currentTarget.value);
              }}
            >
              {mic.devices.value.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label !== '' ? d.label : `${t('mic.title')} ${String(i + 1)}`}
                </option>
              ))}
            </select>
          </label>
          <LevelMeter level={mic.level.value} label={t('mic.title')} tone={mic.hasSignal.value ? 'ok' : 'accent'} segments={20} />
        </>
      ) : null}
      {live ? (
        <p class={sending === 'sending' ? 'wp-line is-ok' : 'wp-line is-problem'}>
          <Icon name={sending === 'sending' ? 'check' : 'mic'} size={18} />
          {sending === 'sending' ? t('mic.sending') : sending === 'connecting' ? t('mic.connecting') : sending === 'failed' ? (mic.retrying.value ? t('mic.autoRetry') : t('mic.failed')) : t('mic.notSending')}
        </p>
      ) : null}
      {live && sending === 'failed' && !mic.retrying.value ? (
        <Button
          variant="secondary"
          icon="refresh"
          onClick={() => {
            void mic.publish();
          }}
        >
          {t('mic.retry')}
        </Button>
      ) : null}
    </section>
  );
}

/** A demo church's daily minutes (null for a normal church), read again when the service starts or stops and every minute. */
function useDemo(session: LiveSession<OperatorMic>): DemoStatus | null {
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  const running = session.running.value;
  useEffect(() => {
    const read = (): void => {
      void api
        .state()
        .then((r) => {
          setDemo(r.demo ?? null);
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, [running]);
  return demo;
}
