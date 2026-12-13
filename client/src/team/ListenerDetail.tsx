/**
 * One listener, opened: why they might have a problem and what to do, the delay
 * split into translation and delivery with how it changed over the service, the
 * remote actions, the name the team gives the phone, and its history.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, TextField } from '../ui/index.ts';
import { api, type EventLanguage, type HelpThread, type ListenerDetail as Detail, type ListenerInfo, type MessagePreset, type RemoteCommand, type ServiceSnapshot } from './api.ts';
import { delayOf } from './delay.ts';
import { DelayChart } from './DelayChart.tsx';
import { FixDelayButton } from './FixDelay.tsx';
import { errorText } from './TeamApp.tsx';
import { t, tCount, secondsText, timeText, dateText, dateTimeText, languageInTeamLang, teamLang } from './i18n.ts';

export type Cause = 'noHeadphones' | 'away' | 'weak' | 'notStarted' | 'stalled' | 'receiving' | 'unknown';

/** The most likely reason a listener hears nothing, from what their phone reported. */
export function causeOf(listener: ListenerInfo): Cause {
  if (listener.diag === null) return 'unknown';
  const h = listener.health;
  // The installed app keeps the sound off without headphones: nothing else explains it better.
  if (h.heldForHeadphones) return 'noHeadphones';
  if (h.status === 'away') return 'away';
  if (h.weak) return 'weak';
  if (h.audioOk === false) return 'stalled';
  if (h.status === 'opened' || h.status === 'reading') return 'notStarted';
  if (h.audioOk === true) return 'receiving';
  return 'unknown';
}

/** The person wrote to the team and the team has not marked it resolved. */
export function helpOpen(listener: ListenerInfo): boolean {
  const help = listener.help;
  return help != null && help.escalated && help.solved !== true;
}

/** Flagged by the person themselves, or visibly not getting sound. */
export function hasProblem(listener: ListenerInfo): boolean {
  return listener.problem || helpOpen(listener) || listener.health.weak || listener.health.audioOk === false || listener.health.heldForHeadphones;
}

/** One line on what the phone's help guide found, for the listener list; null when it was never opened. */
export function helpNote(listener: ListenerInfo): { text: string; bad: boolean } | null {
  const help = listener.help;
  if (help == null) return null;
  if (help.escalated) return { text: t('help.wrote', { n: help.messages }), bad: help.solved !== true };
  if (help.solved === true) return { text: t('help.solvedAlone'), bad: false };
  if (help.issue === null) return null;
  return { text: t('help.inGuide', { issue: t(`help.issue.${help.issue}`) }), bad: false };
}

/** What the guide found and the conversation, in the team member's language. */
function HelpConversation({ help }: { help: HelpThread }): JSX.Element {
  const tried = help.tried.map((s) => t(`help.step.${s}`)).join(', ');
  return (
    <div class="tm-help">
      <h4 class="tm-detail__heading">{t('help.title')}</h4>
      {help.issue !== null ? (
        <p class="tm-help__issue">
          <strong>{t(`help.issue.${help.issue}`)}</strong>
          {help.solved === true && !help.escalated ? <span class="tm-status is-ok">{t('help.solvedAlone')}</span> : null}
        </p>
      ) : null}
      <p class="tm-muted tm-small">{tried !== '' ? t('help.tried', { steps: tried }) : t('help.triedNone')}</p>
      {help.messages.length > 0 ? (
        <>
          <h4 class="tm-detail__heading">{t('help.conversation')}</h4>
          <ol class="tm-chat">
            {help.messages.map((m) => (
              <li key={m.id} class={m.from === 'team' ? 'tm-chat__line is-team' : 'tm-chat__line'}>
                <span class="tm-chat__who">
                  {m.from === 'team' ? t('help.fromTeam') : t('help.fromListener')} · {timeText(m.atMs)}
                </span>
                <span class="tm-chat__text" {...(m.untranslated && m.language !== null ? { lang: m.language } : {})}>
                  {m.text}
                </span>
                {m.original !== null ? (
                  <span class="tm-chat__original" {...(m.language !== null ? { lang: m.language } : {})}>
                    {t('help.original', { text: m.original })}
                  </span>
                ) : null}
                {m.untranslated ? <span class="tm-chat__original">{t('help.untranslated')}</span> : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}

function seconds(ms: number | null): string {
  return ms === null ? t('delay.unknown') : t('delay.seconds', { seconds: secondsText(ms) });
}

export interface ListenerDetailProps {
  readonly listener: ListenerInfo;
  readonly service: ServiceSnapshot | null;
  readonly languages: readonly EventLanguage[];
}

export function ListenerDetail({ listener, service, languages }: ListenerDetailProps): JSX.Element {
  const code = listener.deviceCode;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [name, setName] = useState(listener.name ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = (): void => {
      void api
        .listener(code, teamLang.value)
        .then((d) => {
          if (alive) setDetail(d);
        })
        .catch(() => undefined);
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // A new message from the phone (the list counts them) is fetched at once, not on the next tick.
  }, [code, teamLang.value, listener.help?.messages ?? 0]);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, 3000);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  const run = (work: () => Promise<unknown>, done: string = t('action.sent')): void => {
    setBusy(true);
    setError(null);
    void work()
      .then(() => {
        setNotice(done);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const preset = (which: MessagePreset): void => {
    run(() => api.messagePreset(code, which));
  };
  const command = (which: RemoteCommand, data?: Record<string, unknown>): void => {
    run(() => api.command(code, which, data));
  };

  const delay = delayOf(listener, service);
  const problem = hasProblem(listener);
  const cause = causeOf(listener);
  const tone = listener.tone;
  const languageName = listener.language !== null ? languageInTeamLang(listener.language) : '';

  return (
    <div class="tm-detail">
      {problem ? (
        <div class="tm-detail__problem">
          <div>
            <p class="tm-detail__cause">{t(`cause.${cause}`)}</p>
            <p class="tm-detail__advice">{t(`advice.${cause}`)}</p>
          </div>
          {listener.problem ? (
            <Button
              variant="secondary"
              icon="check"
              disabled={busy}
              onClick={() => {
                run(() => api.resolve(code));
              }}
            >
              {t('problem.resolve')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <section class="tm-detail__section">
        <dl class="tm-figures">
          <div class={['tm-figure', delay.level !== null ? `is-${delay.level}` : ''].filter(Boolean).join(' ')}>
            <dt>{t('delay.total')}</dt>
            <dd>
              {seconds(delay.totalMs)}
              {delay.level !== null ? <span class="tm-figure__level">{t(`delay.level.${delay.level}`)}</span> : null}
            </dd>
          </div>
          <div class="tm-figure">
            <dt>{t('delay.translation')}</dt>
            <dd>{seconds(delay.translationMs)}</dd>
            <dd class="tm-figure__note">{t('delay.translationNote', { language: languageName })}</dd>
          </div>
          <div class="tm-figure">
            <dt>{t('delay.delivery')}</dt>
            <dd>{seconds(delay.deliveryMs)}</dd>
            <dd class="tm-figure__note">{t('delay.deliveryNote')}</dd>
          </div>
        </dl>
        <FixDelayButton deviceCode={code} connId={listener.connId} {...(listener.language !== null ? { language: listener.language } : {})} eligible={delay.level === 'warn' || delay.level === 'bad'} />
        <p class="tm-muted tm-small">{t('delay.headphones')}</p>
        <h4 class="tm-detail__heading">{t('delay.overService')}</h4>
        <DelayChart series={detail?.series ?? []} />
      </section>

      <section class="tm-detail__section">
        {detail?.help ? <HelpConversation help={detail.help} /> : null}
        <h4 class="tm-detail__heading">{t('action.message')}</h4>
        <div class="tm-row">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              preset('start-audio');
            }}
          >
            {t('action.msgStart')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              preset('volume');
            }}
          >
            {t('action.msgVolume')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              preset('headphones');
            }}
          >
            {t('action.msgHeadphones')}
          </Button>
        </div>
        <form
          class="tm-inline"
          onSubmit={(e) => {
            e.preventDefault();
            const text = typed.trim();
            if (text === '') return;
            run(() =>
              api.messageText(code, text).then(() => {
                setTyped('');
                void api
                  .listener(code, teamLang.value)
                  .then(setDetail)
                  .catch(() => undefined);
              }),
            );
          }}
        >
          <TextField
            label={(detail?.help?.messages.length ?? 0) > 0 ? t('help.reply') : t('action.msgTyped')}
            hint={t('action.msgTypedNote')}
            value={typed}
            maxLength={280}
            onInput={(e) => {
              setTyped(e.currentTarget.value);
            }}
          />
          <Button variant="secondary" type="submit" icon="message" disabled={busy || typed.trim() === ''}>
            {t('action.send')}
          </Button>
        </form>

        <h4 class="tm-detail__heading">{t('action.remote')}</h4>
        <div class="tm-row">
          <Button
            variant="outline"
            icon="refresh"
            disabled={busy}
            onClick={() => {
              command('reconnect');
            }}
          >
            {t('action.reconnect')}
          </Button>
          <Button
            variant="outline"
            icon="volume"
            disabled={busy}
            onClick={() => {
              command('test-tone');
            }}
          >
            {t('action.tone')}
          </Button>
          <Button
            variant="outline"
            icon="text"
            disabled={busy}
            onClick={() => {
              command('switch-text');
            }}
          >
            {t('action.text')}
          </Button>
          <Button
            variant="outline"
            icon="signal"
            disabled={busy}
            onClick={() => {
              command('low-bandwidth', { on: !listener.health.lowBandwidth });
            }}
          >
            {listener.health.lowBandwidth ? t('action.lowBandwidthOff') : t('action.lowBandwidth')}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              command('reload');
            }}
          >
            {t('action.reload')}
          </Button>
        </div>
        {languages.length > 1 ? (
          <label class="tm-select tm-select--inline">
            <span class="tm-select__label">{t('action.language')}</span>
            <select
              value={listener.language ?? ''}
              disabled={busy}
              onChange={(e) => {
                command('change-language', { language: e.currentTarget.value });
              }}
            >
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.displayName}
                </option>
              ))}
            </select>
            <span class="tm-select__hint">{t('action.languageNote')}</span>
          </label>
        ) : null}
        <div class="tm-detail__status" aria-live="polite">
          {notice !== null ? <p class="tm-status is-ok">{notice}</p> : null}
          {error !== null ? <p class="tm-error">{error}</p> : null}
          {tone ? (
            <p class="tm-tone">
              <strong class={tone.played ? 'is-ok' : 'is-bad'}>{t(tone.played ? 'tone.played' : 'tone.failed', { time: timeText(tone.atMs) })}</strong> {t('tone.note')}
            </p>
          ) : null}
        </div>
        <p class="tm-muted tm-small">{t('action.cannot')}</p>
      </section>

      <section class="tm-detail__section">
        <form
          class="tm-inline"
          onSubmit={(e) => {
            e.preventDefault();
            const value = name.trim();
            run(() => api.nameListener(code, value === '' ? null : value));
          }}
        >
          <TextField
            label={t('name.label')}
            value={name}
            maxLength={60}
            onInput={(e) => {
              setName(e.currentTarget.value);
            }}
          />
          <Button variant="secondary" type="submit" disabled={busy}>
            {t('name.save')}
          </Button>
        </form>

        <h4 class="tm-detail__heading">{t('history.title')}</h4>
        {detail?.history ? (
          <p class="tm-muted">
            {t('history.first', { date: dateText(detail.history.firstSeenAt) })} <span class="tm-nowrap">{tCount('services', detail.history.services)}</span>
          </p>
        ) : (
          <p class="tm-muted">{t('history.none')}</p>
        )}
        {detail && detail.visits.length > 0 ? (
          <ul class="tm-visits">
            {detail.visits.slice(0, 8).map((v) => (
              <li key={v.connectedAt}>
                <span class="tm-visits__when">{dateTimeText(v.connectedAt)}</span>
                <span>{v.language !== null ? languageInTeamLang(v.language) : ''}</span>
                <span class="tm-muted">{v.avgDeliveryMs !== null ? t('history.delivery', { seconds: secondsText(v.avgDeliveryMs) }) : ''}</span>
                {v.problem ? <span class="tm-status is-bad">{t('history.problem')}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}

        <div class="tm-detail__block">
          <Button
            variant="danger"
            icon="block"
            disabled={busy}
            onClick={() => {
              run(() => api.block(code, true));
            }}
          >
            {t('action.block')}
          </Button>
          <p class="tm-muted tm-small">{t('action.blockNote')}</p>
        </div>
      </section>
    </div>
  );
}
