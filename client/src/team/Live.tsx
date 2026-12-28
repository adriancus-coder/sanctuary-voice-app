/**
 * Operator, live (SPEC screen 6; wide, also usable on a phone): quick signals,
 * the microphone, languages, songs and line-out on the left, the listeners on
 * the right.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Flag, Icon, Pill, TextField, type IconName } from '../ui/index.ts';
import { api, type Account, type BridgeView, type EventLanguage, type ListenerInfo, type ServiceSnapshot, type SignalsView, type SignalStatus } from './api.ts';
import { STREAM_VOICES } from '../../../src/lib/voices.ts';
import { streamOf } from '../listener/realtime.ts';
import { MicCard, MoreHelp } from './Before.tsx';
import { AddLanguage } from './AddLanguage.tsx';
import { SongsCard } from './Worship.tsx';
import { LineOutCard } from './LineOutLinks.tsx';
import { MonitorCard } from './MonitorCard.tsx';
import { ParticipantLinkCard } from './ParticipantLink.tsx';
import { ListenerRules } from './ListenerRules.tsx';
import { delayOf, levelOf } from './delay.ts';
import { FixDelayButton } from './FixDelay.tsx';
import { ListenerDetail, causeOf, hasProblem, helpNote, helpOpen } from './ListenerDetail.tsx';
import type { OperatorMic } from './mic.ts';
import { errorText } from './TeamApp.tsx';
import { CARD_IDS } from './status-alerts.ts';
import { loadShowFlags, showFlags } from './flags.ts';
import { t, tCount, teamLang, secondsText } from './i18n.ts';

/** How long "Anulează" stays after a tap: as long as the banner is on the phones. */
const SIGNAL_MS = 6000;
const TYPED_MS = 12_000;

function labelOf(signal: SignalStatus): string {
  const own = signal.translations[teamLang.value] ?? signal.translations['en'];
  return own ?? Object.values(signal.translations)[0] ?? signal.id;
}

/** The picture on each built-in quick signal; a signal without one gets the speech bubble. */
const SIGNAL_ICONS: Readonly<Record<string, IconName>> = { stand: 'stand', sit: 'sit', pray: 'pray', bible: 'book', break: 'pause' };

/** A second tap this soon after a signal is a slip of the finger, not a new signal. */
const DOUBLE_TAP_MS = 1500;

interface Sent {
  readonly id: string;
  readonly atMs: number;
  readonly text: string;
  readonly untilMs: number;
  readonly withdrawn: boolean;
}

function Signals(): JSX.Element {
  const [view, setView] = useState<SignalsView | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [now, setNow] = useState(Date.now());
  const [other, setOther] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = (): void => {
      void api
        .signals()
        .then((v) => {
          if (alive) setView(v);
        })
        .catch(() => undefined);
    };
    load();
    // Cues are prepared in the background after Start; pick up their status once they are likely done.
    const timer = setTimeout(load, 8000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (sent === null) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= sent.untilMs) setSent(null);
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [sent]);

  const fire = (signal: SignalStatus): void => {
    setBusy(true);
    setError(null);
    void api
      .fireSignal(signal.id)
      .then(() => {
        setSent({ id: signal.id, atMs: Date.now(), text: labelOf(signal), untilMs: Date.now() + SIGNAL_MS, withdrawn: false });
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const broadcast = (): void => {
    const message = text.trim();
    if (message === '') return;
    setBusy(true);
    setError(null);
    void api
      .broadcast(message)
      .then((res) => {
        setSent({ id: res.id, atMs: Date.now(), text: message, untilMs: Date.now() + TYPED_MS, withdrawn: false });
        setText('');
        setOther(false);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const withdraw = (): void => {
    if (sent === null) return;
    void api
      .cancelSignal(sent.id)
      .then(() => {
        setSent({ ...sent, withdrawn: true, untilMs: Date.now() + 2000 });
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };

  const untranslated = view !== null && !view.canTranslate && view.signals.some((s) => s.languages.some((l) => !l.translated));
  const left = sent !== null ? Math.max(1, Math.ceil((sent.untilMs - now) / 1000)) : 0;

  return (
    <section class="tm-signals" aria-labelledby="tm-signals-title">
      <h2 class="tm-section" id="tm-signals-title">
        {t('signals.title')}
      </h2>
      <div class="tm-signals__row">
        {(view?.signals ?? []).map((s) => (
          <button
            key={s.id}
            type="button"
            class="tm-signal"
            disabled={busy || (sent !== null && now - sent.atMs < DOUBLE_TAP_MS)}
            onClick={() => {
              fire(s);
            }}
          >
            <span class="tm-signal__icon" aria-hidden="true">
              <Icon name={SIGNAL_ICONS[s.id] ?? 'message'} size={26} />
            </span>
            <span class="tm-signal__label">{labelOf(s)}</span>
          </button>
        ))}
        <button
          type="button"
          class="tm-signal tm-signal--other"
          aria-expanded={other}
          onClick={() => {
            setOther(!other);
          }}
        >
          <span class="tm-signal__icon" aria-hidden="true">
            <Icon name="plus" size={22} />
          </span>
          <span class="tm-signal__label">{t('signals.other')}</span>
        </button>
      </div>
      {other ? (
        <form
          class="tm-inline tm-signals__other"
          onSubmit={(e) => {
            e.preventDefault();
            broadcast();
          }}
        >
          <TextField
            label={t('signals.otherLabel')}
            hint={t('signals.otherNote')}
            value={text}
            maxLength={280}
            // The operator just asked for this field; typing can start at once.
            autoFocus
            onInput={(e) => {
              setText(e.currentTarget.value);
            }}
          />
          <Button variant="primary" type="submit" disabled={busy || text.trim() === ''}>
            {t('signals.send')}
          </Button>
        </form>
      ) : null}
      <div aria-live="polite">
        {sent !== null ? (
          <div class="tm-sent">
            <p class="tm-sent__text">{sent.withdrawn ? t('signals.cancelled') : t('signals.sent', { text: sent.text })}</p>
            {!sent.withdrawn ? (
              <Button variant="outline" onClick={withdraw}>
                {`${t('signals.cancel')} (${String(left)})`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {error !== null ? <p class="tm-error">{error}</p> : null}
      </div>
      {untranslated ? <p class="tm-warning">{t('signals.englishFallback')}</p> : null}
      {view !== null && !view.canVoice ? <p class="tm-warning">{t('signals.noVoice')}</p> : null}
    </section>
  );
}

/**
 * The voice one language's translation is spoken in. Everybody on the language
 * hears the same one: a second voice would be a second paid session. Changing
 * it while people listen costs them a moment of silence.
 */
function VoiceSelect({ language }: { language: EventLanguage }): JSX.Element {
  const saved = language.voice ?? '';
  // What was just picked, until the page's language list has it too.
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPicked(null);
  }, [saved]);
  return (
    <label class="tm-select tm-langrow__voice">
      <span class="tm-select__label">{t('langs.voice')}</span>
      <select
        value={picked ?? saved}
        onChange={(e) => {
          const voice = e.currentTarget.value;
          setPicked(voice);
          setError(null);
          void api.setVoice(language.code, voice === '' ? null : voice).catch((err: unknown) => {
            setPicked(null);
            setError(errorText(err));
          });
        }}
      >
        {STREAM_VOICES.map((v) => (
          <option key={v.id ?? ''} value={v.id ?? ''}>
            {t(v.labelKey.replace('langs.voice.', 'langs.voicePick.'))}
          </option>
        ))}
      </select>
      {error !== null ? (
        <span class="tm-error" role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function LanguagesCard({
  service,
  languages,
  listeners,
  busy,
  onAdd,
}: {
  service: ServiceSnapshot;
  languages: readonly EventLanguage[];
  listeners: readonly ListenerInfo[];
  busy: boolean;
  onAdd: (code: string) => void;
}): JSX.Element {
  useEffect(loadShowFlags, []);
  return (
    <Card title={t('langs.title')} icon="language" id={CARD_IDS.languages}>
      <ul class="tm-langrows">
        {languages.map((l) => {
          const state = streamOf(service, l.code);
          const count = listeners.filter((p) => p.language === l.code).length;
          const translationMs = state && state.latencyMs !== null ? state.latencyMs + state.lagMs : null;
          let note: string | null = null;
          const notStarting = state !== undefined && !state.active && (state.startFailures ?? 0) > 0;
          // Reconnecting for a while without success is a problem, not the usual short blip.
          const reconnectFailing = state?.active === true && !state.connected && state.reconnectFailing === true;
          const capped = state?.capped === true;
          const halted = service.halted === true && state !== undefined && !state.active;
          const failing = notStarting || reconnectFailing || capped || halted;
          if (halted) note = t('langs.halted');
          else if (capped) note = t('langs.capped');
          else if (notStarting) note = t('langs.notStarting');
          else if (reconnectFailing) note = t('langs.reconnectFailing');
          else if (service.waitingForVoice === true && state !== undefined) note = t('langs.waitingVoice');
          else if (state?.muted === true) note = t('langs.sameLanguage');
          else if (state?.active === true && !state.connected) note = t('langs.reconnecting');
          else if (translationMs !== null) note = t('langs.translationDelay', { seconds: secondsText(translationMs) });
          return (
            <li key={l.code} class={['tm-langrow', failing ? 'is-problem' : '', count > 0 ? 'has-listeners' : ''].filter(Boolean).join(' ')}>
              <span class="tm-langrow__head">
                <Flag code={l.code} show={showFlags.value} size="sm" />
                <span class="tm-langrow__name" lang={l.code}>
                  {l.displayName}
                </span>
              </span>
              <span class={count > 0 ? 'tm-langrow__count' : 'tm-langrow__count is-waiting'}>
                <span class="tm-langrow__dot" aria-hidden="true" />
                {count > 0 ? tCount('listeners', count) : t('langs.waiting')}
              </span>
              {note !== null ? <span class={failing ? 'tm-langrow__note is-problem' : 'tm-langrow__note'}>{note}</span> : null}
              <VoiceSelect language={l} />
              {state !== undefined ? <FixDelayButton language={l.code} eligible={(state.active && translationMs !== null && levelOf(translationMs) !== 'ok') || (!state.active && state.consumers > 0 && service.waitingForVoice !== true)} variant="outline" /> : null}
            </li>
          );
        })}
      </ul>
      {/* Added mid-service: phones offer it at once, nobody already listening is interrupted. Removing waits until after the service. */}
      <AddLanguage languages={languages} busy={busy} onAdd={onAdd} />
      <MoreHelp>{t('langs.addLive')}</MoreHelp>
    </Card>
  );
}

function statusNote(listener: ListenerInfo): string | null {
  const h = listener.health;
  // Wanted sound, and the app holds it back: that is why they hear nothing.
  if (h.heldForHeadphones) return t('status.noHeadphones');
  if (h.weak) return t('status.weak');
  if (h.audioOk === false) return t('status.audioStalled');
  // Known only for the installed app; a browser listener never gets this note.
  if (h.headphones === false) return t('status.noHeadphones');
  if (h.lowBandwidth) return t('status.lowBandwidth');
  if (h.audioOk === true) return t('status.audioOk');
  return null;
}
const STATUS_KEY: Record<ListenerInfo['health']['status'], string> = {
  opened: 'status.opened',
  listening: 'status.listening',
  'listening-reading': 'status.listeningReading',
  reading: 'status.reading',
  away: 'status.away',
};

function ListenerRow({
  listener,
  service,
  languages,
  open,
  onToggle,
}: {
  listener: ListenerInfo;
  service: ServiceSnapshot;
  languages: readonly EventLanguage[];
  open: boolean;
  onToggle: () => void;
}): JSX.Element {
  const problem = hasProblem(listener);
  const delay = delayOf(listener, service);
  const note = statusNote(listener);
  const help = helpNote(listener);
  const language = languages.find((l) => l.code === listener.language);
  const detailId = `tm-detail-${listener.deviceCode}`;
  return (
    <>
      <tr class={[problem ? 'is-problem' : '', open ? 'is-open' : ''].filter(Boolean).join(' ')}>
        <td data-label={t('col.code')}>
          <button type="button" class="tm-code" aria-expanded={open} aria-controls={detailId} aria-label={open ? t('listeners.close') : t('listeners.open', { code: listener.deviceCode })} onClick={onToggle}>
            {listener.deviceCode}
          </button>
        </td>
        <td data-label={t('col.name')}>{listener.name ?? ''}</td>
        <td data-label={t('col.language')}>{language?.displayName ?? listener.language ?? ''}</td>
        <td data-label={t('col.state')}>
          <div>
            <span class="tm-state">{t(STATUS_KEY[listener.health.status])}</span>
            {note !== null ? <span class={['tm-state__note', listener.health.weak || listener.health.audioOk === false || listener.health.heldForHeadphones ? 'is-bad' : ''].filter(Boolean).join(' ')}>{note}</span> : null}
            {problem ? <span class="tm-state__cause">{t(`cause.${causeOf(listener)}`)}</span> : null}
            {help !== null ? <span class={help.bad ? 'tm-state__note tm-state__help is-bad' : 'tm-state__note tm-state__help'}>{help.text}</span> : null}
          </div>
        </td>
        <td data-label={t('col.phone')}>
          {listener.health.device !== null ? (
            <div>
              {listener.health.device.split(' · ').map((part) => (
                <span key={part} class="tm-phone__part">
                  {part}
                </span>
              ))}
              {listener.health.app !== null ? <span class="tm-state__note">{listener.health.app}</span> : null}
            </div>
          ) : null}
        </td>
        <td data-label={t('col.delay')} class="tm-delay">
          {delay.totalMs !== null && delay.level !== null ? (
            <span class={`tm-delay__value is-${delay.level}`}>
              <span class="tm-delay__dot" aria-hidden="true" />
              {t('delay.seconds', { seconds: secondsText(delay.totalMs) })}
              <span class="tm-state__note">{t(`delay.level.${delay.level}`)}</span>
            </span>
          ) : (
            <span class="tm-muted">{t('delay.unknown')}</span>
          )}
          <FixDelayButton deviceCode={listener.deviceCode} connId={listener.connId} {...(listener.language !== null ? { language: listener.language } : {})} eligible={delay.level === 'bad'} variant="outline" />
        </td>
      </tr>
      {open ? (
        <tr class={['tm-detailrow', problem ? 'is-problem' : ''].filter(Boolean).join(' ')}>
          <td colSpan={6} id={detailId}>
            <ListenerDetail listener={listener} service={service} languages={languages} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** Sound on: the phone says it plays (screen on or off). Mirrors the server's choice for a room reconnect. */
function hasSoundOn(listener: ListenerInfo): boolean {
  return listener.language !== null && (listener.health.status === 'listening' || listener.health.status === 'listening-reading');
}

/** "Reconectează pe toți cu sunetul pornit" and "Reîncarcă la toți" (after a confirmation), for the whole room. */
function RoomActions({ listeners }: { listeners: readonly ListenerInfo[] }): JSX.Element | null {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);
  if (listeners.length === 0) return null;
  const withSound = listeners.filter(hasSoundOn).length;

  const send = (command: 'reload' | 'reconnect'): void => {
    setConfirming(false);
    setBusy(true);
    setError(null);
    void api
      .commandAll(command)
      .then((r) => {
        setNotice(r.devices > 0 ? t('room.sent', { phones: tCount('phones', r.devices) }) : t('room.none'));
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <div class="tm-room" role="group" aria-label={t('room.title')}>
      {confirming ? (
        <div class="tm-set__confirm">
          <p>{t('room.reloadConfirm', { n: listeners.length })}</p>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              send('reload');
            }}
          >
            {t('room.reloadYes')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setConfirming(false);
            }}
          >
            {t('room.cancel')}
          </Button>
        </div>
      ) : (
        <div class="tm-row">
          <Button
            variant="outline"
            icon="refresh"
            disabled={busy || withSound === 0}
            onClick={() => {
              send('reconnect');
            }}
          >
            {t('room.reconnect', { n: withSound })}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setConfirming(true);
            }}
          >
            {t('room.reload', { n: listeners.length })}
          </Button>
        </div>
      )}
      <div aria-live="polite">
        {notice !== null ? <p class="tm-status is-ok">{notice}</p> : null}
        {error !== null ? <p class="tm-error">{error}</p> : null}
      </div>
    </div>
  );
}

function ListenersCard({ account, service, languages, listeners }: { account: Account; service: ServiceSnapshot; languages: readonly EventLanguage[]; listeners: readonly ListenerInfo[] }): JSX.Element {
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  // Rows the operator opened or closed by hand; a listener with a problem opens by itself.
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const troubled = listeners.filter(hasProblem);
  const shown = filter === 'problems' ? troubled : listeners;

  return (
    <Card title={t('listeners.title')} icon="users" class="tm-listeners" id={CARD_IDS.listeners}>
      <div class="tm-filters" role="group" aria-label={t('listeners.title')}>
        <Pill
          active={filter === 'all'}
          aria-pressed={filter === 'all'}
          onClick={() => {
            setFilter('all');
          }}
        >
          {`${t('filter.all')} ${String(listeners.length)}`}
        </Pill>
        <Pill
          active={filter === 'problems'}
          aria-pressed={filter === 'problems'}
          class={troubled.length > 0 ? 'has-problems' : ''}
          onClick={() => {
            setFilter('problems');
          }}
        >
          {`${t('filter.problems')} ${String(troubled.length)}`}
        </Pill>
      </div>
      <RoomActions listeners={listeners} />
      {shown.length === 0 ? (
        <p class="tm-empty">{filter === 'problems' ? t('listeners.noProblems') : t('listeners.empty')}</p>
      ) : (
        <table class="tm-table tm-table--listeners">
          <thead>
            <tr>
              <th scope="col">{t('col.code')}</th>
              <th scope="col">{t('col.name')}</th>
              <th scope="col">{t('col.language')}</th>
              <th scope="col">{t('col.state')}</th>
              <th scope="col">{t('col.phone')}</th>
              <th scope="col">{t('col.delay')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const open = toggled[l.deviceCode] ?? (l.problem || helpOpen(l));
              return (
                <ListenerRow
                  key={l.connId}
                  listener={l}
                  service={service}
                  languages={languages}
                  open={open}
                  onToggle={() => {
                    setToggled({ ...toggled, [l.deviceCode]: !open });
                  }}
                />
              );
            })}
          </tbody>
        </table>
      )}
      <ListenerRules account={account} place="live" />
    </Card>
  );
}

export interface LiveProps {
  readonly account: Account;
  readonly service: ServiceSnapshot;
  readonly roster: readonly ListenerInfo[];
  readonly languages: readonly EventLanguage[];
  readonly mic: OperatorMic;
  readonly busy: boolean;
  /** The worship app's connection and the songs, read by the operator's screen. */
  readonly bridge: BridgeView | null;
  readonly onAddLanguage: (code: string) => void;
  /** LIVE-STATUS: the status card, first in the column (LiveStatusCard.tsx). */
  readonly status?: ComponentChildren;
}

export function Live({ account, service, roster, languages, mic, busy, bridge, onAddLanguage, status }: LiveProps): JSX.Element {
  const listeners = roster.filter((p) => p.role === 'listener');
  const outputs = roster.filter((p) => p.role === 'line-out');
  return (
    <div class="tm-live">
      <Signals />
      <div class="tm-live__grid">
        <div class="tm-live__side">
          {status}
          <MicCard mic={mic} live speaking={service.source} />
          <LanguagesCard service={service} languages={languages} listeners={listeners} busy={busy} onAdd={onAddLanguage} />
          <ParticipantLinkCard />
          <MonitorCard service={service} />
          <SongsCard service={service} view={bridge} />
          <LineOutCard outputs={outputs} />
        </div>
        <ListenersCard account={account} service={service} languages={languages} listeners={listeners} />
      </div>
    </div>
  );
}
