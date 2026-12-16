/**
 * The connection to the church's worship app: the "Cântări" card on the live
 * screen (is it connected, what is being sung, are the lyrics ready) and the
 * pairing section of the settings page (pair once with a code, see and close
 * connections, decide whether its screens get the translation text).
 */
import type { JSX } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { Button, Card, Switch } from '../ui/index.ts';
import { api, type Account, type BridgeCode, type BridgeView, type ServiceSnapshot, type TextUsage } from './api.ts';
import { CARD_IDS } from './status-alerts.ts';
import { errorText } from './TeamApp.tsx';
import { clockText, dateTimeText, t } from './i18n.ts';
import { teamHref } from './base.ts';

const POLL_MS = 5000;

/**
 * The bridge's state, re-read every few seconds while the page is visible and
 * `enabled` (the live screen reads it only while the service runs).
 */
export function useBridge(enabled = true): { view: BridgeView | null; reload: () => void } {
  const [view, setView] = useState<BridgeView | null>(null);
  const reload = useCallback(() => {
    void api
      .bridge()
      .then(setView)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    reload();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload, enabled]);
  return { view, reload };
}

/** Until about when (ms) song lyrics cannot be translated, while the worship app is connected: the Google key's daily limit. */
export function songsSpentUntil(view: BridgeView | null): number | null {
  if (!view?.online || view.quotaSpentUntil === null) return null;
  const until = Date.parse(view.quotaSpentUntil);
  return Number.isFinite(until) ? until : null;
}

/** Why the lyrics are not being translated now, if they are not: the daily limit, or no one to translate them for. */
function SongsTranslationNote({ view }: { view: BridgeView }): JSX.Element | null {
  const until = songsSpentUntil(view);
  if (until !== null) {
    return (
      <p class="tm-warning tm-small tm-gap-top" role="status">
        {t('songs.quotaSpent', { time: clockText(until) })}
      </p>
    );
  }
  if (view.canTranslate && view.songs.sections > 0 && view.songs.targets.length === 0) return <p class="tm-muted tm-small tm-gap-top">{t('songs.noTargets')}</p>;
  return null;
}

function SendTextSwitch({ view, reload }: { view: BridgeView; reload: () => void }): JSX.Element {
  return (
    <Switch
      label={t('songs.sendText')}
      hint={t('songs.sendTextHint')}
      checked={view.sendText}
      onChange={(sendText) => {
        void api
          .setBridgeText(sendText)
          .catch(() => undefined)
          .then(reload);
      }}
    />
  );
}

function PauseAtSongsSwitch({ view, reload }: { view: BridgeView; reload: () => void }): JSX.Element {
  return (
    <Switch
      label={t('songs.pauseAtSongs')}
      hint={t('songs.pauseAtSongsHint')}
      checked={view.pauseAtSongs}
      onChange={(pauseAtSongs) => {
        void api
          .setPauseAtSongs(pauseAtSongs)
          .catch(() => undefined)
          .then(reload);
      }}
    />
  );
}

/** The mixer's own sound at songs: off until the team turns it on, with the licence it may need. */
function SongOriginalSwitch({ view, reload }: { view: BridgeView; reload: () => void }): JSX.Element {
  return (
    <>
      <Switch
        label={t('songs.original')}
        hint={t('songs.originalHint')}
        checked={view.songOriginal}
        onChange={(songOriginal) => {
          void api
            .setSongOriginal(songOriginal)
            .catch(() => undefined)
            .then(reload);
        }}
      />
      <p class="tm-muted tm-small tm-set__after">{t('songs.originalLicence')}</p>
    </>
  );
}

/**
 * While a song is on screen: is the speech translation paused, and the button
 * that overrides it for the rest of the song. The state comes with the live
 * service's own updates, so it changes the moment the song does.
 */
function SongPauseNotice({ service }: { service: ServiceSnapshot }): JSX.Element | null {
  const pause = service.songPause;
  if (!service.running || !pause?.song) return null;
  return (
    <div class="tm-songs__pause tm-gap-top">
      <p class={pause.paused ? 'tm-warning tm-small' : 'tm-muted tm-small'}>{pause.paused ? t('songs.paused') : t('songs.running')}</p>
      <Button
        variant={pause.paused ? 'primary' : 'outline'}
        class="tm-gap-top"
        onClick={() => {
          void api.songPause(!pause.paused).catch(() => undefined);
        }}
      >
        {pause.paused ? t('songs.resumeNow') : t('songs.pauseNow')}
      </Button>
    </div>
  );
}

/** Screen 6, left column: "Cântări". `view` is read by the operator's screen, which also shows it in the status bar. */
export function SongsCard({ service, view }: { service: ServiceSnapshot; view: BridgeView | null }): JSX.Element {
  if (!view) return <Card title={t('songs.title')} icon="note" id={CARD_IDS.songs} />;
  const paired = view.pairings[0];
  const { songs } = view;
  return (
    <Card title={t('songs.title')} icon="note" id={CARD_IDS.songs}>
      {view.online ? (
        <>
          <p class="tm-status is-ok">{t('songs.connected')}</p>
          <p class="tm-songs__now">{songs.current ? t('songs.now', { title: songs.current.title, label: songs.current.label }) : t('songs.none')}</p>
          <p class="tm-muted tm-small">{songs.sections > 0 ? t('songs.prepared', { done: songs.translated, total: songs.sections }) : t('songs.waiting')}</p>
          {service.songOriginal === true ? <p class="tm-status is-ok tm-gap-top">{t('songs.originalSending')}</p> : null}
          <SongsTranslationNote view={view} />
          <SongPauseNotice service={service} />
          {!view.canTranslate ? <p class="tm-warning tm-small tm-gap-top">{t('songs.noTranslator')}</p> : !view.canVoice ? <p class="tm-warning tm-small tm-gap-top">{t('songs.noVoice')}</p> : null}
        </>
      ) : (
        <>
          <p class="tm-muted">{t('songs.off')}</p>
          <p class="tm-muted tm-small tm-gap-top">{paired ? t('songs.paired', { name: paired.worshipName || t('worship.unnamed') }) : t('songs.note')}</p>
        </>
      )}
      <a class="tm-link tm-gap-top" href={teamHref('/team/settings#worship')}>
        {t('songs.settings')}
      </a>
    </Card>
  );
}

/** A one-time code, large enough to read out across a room, with what to do with it. */
function CodePanel({ title, code, steps, onHide }: { title: string; code: BridgeCode; steps: readonly string[]; onHide: () => void }): JSX.Element {
  return (
    <div class="tm-codepanel" role="group" aria-label={title}>
      <p class="tm-codepanel__title">{title}</p>
      <p class="tm-codepanel__code">{code.code}</p>
      <p class="tm-muted tm-small">{t('worship.codeValid', { time: clockText(Date.parse(code.expiresAt)) })}</p>
      {steps.length > 0 ? (
        <ol class="tm-codepanel__steps">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      <Button variant="ghost" onClick={onHide}>
        {t('worship.codeHide')}
      </Button>
    </div>
  );
}

/**
 * How many text translation requests went to Google today, and when its daily
 * limit starts again, or until when it is spent. Read with the bridge's state.
 */
function TextUsageSection({ stamp }: { stamp: BridgeView }): JSX.Element | null {
  const [usage, setUsage] = useState<TextUsage | null>(null);
  useEffect(() => {
    void api
      .usage()
      .then(setUsage)
      .catch(() => undefined);
  }, [stamp]);
  if (!usage?.configured) return null;
  const spent = usage.quotaSpentUntil !== null ? Date.parse(usage.quotaSpentUntil) : null;
  return (
    <section class="tm-set" aria-labelledby="tm-usage-heading">
      <h4 class="tm-set__heading" id="tm-usage-heading">
        {t('usage.heading')}
      </h4>
      <p>{t('usage.count', { count: usage.textRequests })}</p>
      {spent !== null ? (
        <p class="tm-warning tm-small">{t('usage.spent', { time: clockText(spent) })}</p>
      ) : (
        <p class="tm-muted tm-small">{t('usage.reset', { time: clockText(Date.parse(usage.resetsAt)) })}</p>
      )}
      <p class="tm-muted tm-small">{t('usage.note')}</p>
    </section>
  );
}

/** The settings page section: pairing, open connections, the text switch. */
export function WorshipSettings({ account }: { account: Account }): JSX.Element {
  const { view, reload } = useBridge();
  const [pairCode, setPairCode] = useState<BridgeCode | null>(null);
  const [connectCode, setConnectCode] = useState<BridgeCode | null>(null);
  const [unpairing, setUnpairing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const owner = account.role === 'owner';

  // A code that was used shows up as a new pairing or connection: stop showing it.
  const pairings = view?.pairings.length ?? 0;
  const connections = view?.connections.length ?? 0;
  useEffect(() => {
    setPairCode(null);
  }, [pairings]);
  useEffect(() => {
    setConnectCode(null);
  }, [connections]);

  const run = (work: () => Promise<unknown>): void => {
    setError(null);
    void work()
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .then(reload);
  };

  if (!view) return <Card title={t('worship.title')} icon="link" id="worship" />;
  return (
    <Card title={t('worship.title')} icon="link" id="worship">
      <p class="tm-muted">{t('worship.intro')}</p>
      {!view.canTranslate ? <p class="tm-warning tm-gap-top">{t('songs.noTranslator')}</p> : !view.canVoice ? <p class="tm-warning tm-gap-top">{t('songs.noVoice')}</p> : null}
      {error !== null ? (
        <p class="tm-error tm-gap-top" role="alert">
          {error}
        </p>
      ) : null}

      <section class="tm-set">
        <h4 class="tm-set__heading">{t('worship.pairings')}</h4>
        {view.pairings.length === 0 ? (
          <p class="tm-muted">{t('worship.notPaired')}</p>
        ) : (
          <ul class="tm-set__list">
            {view.pairings.map((p) => {
              const name = p.worshipName || t('worship.unnamed');
              return (
                <li key={p.id}>
                  <div class="tm-set__what">
                    <span class="tm-set__name">{name}</span>
                    <span class="tm-muted tm-small">
                      {p.lastSeenAt !== null ? t('worship.lastSeen', { date: dateTimeText(p.lastSeenAt) }) : t('worship.pairedOn', { date: dateTimeText(p.pairedAt) })}
                    </span>
                  </div>
                  {!owner ? null : unpairing === p.id ? (
                    <div class="tm-set__confirm" role="group" aria-label={t('worship.unpair')}>
                      <p>{t('worship.unpairConfirm', { name })}</p>
                      <Button
                        variant="danger"
                        onClick={() => {
                          setUnpairing(null);
                          run(() => api.bridgeUnpair(p.id));
                        }}
                      >
                        {t('worship.unpairYes')}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setUnpairing(null);
                        }}
                      >
                        {t('worship.cancel')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setUnpairing(p.id);
                      }}
                    >
                      {t('worship.unpair')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {pairCode ? (
          <CodePanel
            title={t('worship.codeTitle')}
            code={pairCode}
            steps={[t('worship.step1'), t('worship.step2', { address: location.origin }), t('worship.step3')]}
            onHide={() => {
              setPairCode(null);
            }}
          />
        ) : owner ? (
          <Button
            variant={view.pairings.length === 0 ? 'primary' : 'outline'}
            class="tm-gap-top"
            onClick={() => {
              run(async () => {
                setPairCode(await api.bridgePairCode());
              });
            }}
          >
            {t('worship.pairCode')}
          </Button>
        ) : (
          <p class="tm-muted tm-small tm-gap-top">{t('worship.ownerOnly')}</p>
        )}
      </section>

      <section class="tm-set">
        <h4 class="tm-set__heading">{t('worship.connections')}</h4>
        {view.connections.length === 0 ? (
          <p class="tm-muted">{t('worship.noConnections')}</p>
        ) : (
          <ul class="tm-set__list">
            {view.connections.map((c) => (
              <li key={c.id}>
                <div class="tm-set__what">
                  <span class="tm-set__name">{c.eventName || t('worship.eventUnnamed')}</span>
                  <span class={c.online ? 'tm-status is-ok' : 'tm-status'}>{c.online ? t('worship.online') : t('worship.offline')}</span>
                  <span class="tm-muted tm-small">{t('worship.since', { date: dateTimeText(c.connectedAt) })}</span>
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    run(() => api.bridgeDisconnect(c.id));
                  }}
                >
                  {t('worship.disconnect')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {connectCode ? (
          <CodePanel
            title={t('worship.connectCodeTitle')}
            code={connectCode}
            steps={[]}
            onHide={() => {
              setConnectCode(null);
            }}
          />
        ) : (
          <>
            <Button
              variant="outline"
              class="tm-gap-top"
              onClick={() => {
                run(async () => {
                  setConnectCode(await api.bridgeConnectCode());
                });
              }}
            >
              {t('worship.connectCode')}
            </Button>
            <p class="tm-muted tm-small tm-set__after">{t('worship.connectCodeNote')}</p>
          </>
        )}
      </section>

      <section class="tm-set">
        <SendTextSwitch view={view} reload={reload} />
      </section>
      <section class="tm-set">
        <PauseAtSongsSwitch view={view} reload={reload} />
      </section>
      <section class="tm-set">
        <SongOriginalSwitch view={view} reload={reload} />
      </section>
      <TextUsageSection stamp={view} />
    </Card>
  );
}
