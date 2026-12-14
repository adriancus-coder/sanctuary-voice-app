/**
 * Operator, before start (SPEC screen 5; phone-first): the microphone with its
 * level, the speaker's language in one line, the translation languages, the
 * large Start button and the listener link with its QR. What is set once lives
 * in Settings.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Flag, Icon, LevelMeter } from '../ui/index.ts';
import { api, type Account, type EventLanguage } from './api.ts';
import type { OperatorMic } from './mic.ts';
import { t, tCount, has, languageInTeamLang } from './i18n.ts';
import { AddLanguage } from './AddLanguage.tsx';
import { CARD_IDS } from './status-alerts.ts';
import { ParticipantLinkCard } from './ParticipantLink.tsx';
import { MicProcessing } from './MicProcessing.tsx';
import { loadShowFlags, showFlags } from './flags.ts';

export function MicCard({ mic, live, speaking }: { mic: OperatorMic; live: boolean; speaking?: string | null }): JSX.Element {
  const permission = mic.permission.value;
  const sending = mic.sending.value;
  return (
    <Card title={t('mic.title')} icon="mic" class="tm-mic" id={CARD_IDS.mic}>
      {permission === 'unknown' ? (
        <>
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
          <p class="tm-muted tm-gap-top">{t('mic.allowNote')}</p>
        </>
      ) : null}
      {permission === 'blocked' ? (
        <p class="tm-error" role="alert">
          {t('mic.blocked')}
        </p>
      ) : null}
      {permission === 'none' ? <p class="tm-muted">{t('mic.none')}</p> : null}
      {permission === 'granted' ? (
        <>
          <label class="tm-select">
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
          <LevelMeter level={mic.level.value} label={t('mic.title')} tone={mic.hasSignal.value ? 'ok' : 'accent'} segments={24} />
          <p class={['tm-status', mic.hasSignal.value ? 'is-ok' : ''].filter(Boolean).join(' ')}>
            <Icon name={mic.hasSignal.value ? 'check' : 'mic'} size={18} />
            {mic.hasSignal.value ? t('mic.signal') : t('mic.noSignal')}
          </p>
          <MicProcessing mic={mic} />
        </>
      ) : null}
      {live ? (
        <>
          <p class="tm-mic__speaker">{speaking != null ? t('mic.speaking', { language: languageInTeamLang(speaking) }) : t('mic.waitingSpeaker')}</p>
          {sending === 'sending' ? <p class="tm-muted">{t('mic.sending')}</p> : null}
          {sending === 'connecting' ? <p class="tm-muted">{t('mic.connecting')}</p> : null}
          {sending === 'failed' ? (
            <div class="tm-error tm-mic__failed" role="alert">
              <p>{has(`error.${mic.failure.value ?? ''}`) ? t(`error.${mic.failure.value ?? ''}`) : t('mic.failed')}</p>
              {mic.retrying.value ? <p class="tm-muted">{t('mic.autoRetry')}</p> : null}
              <Button
                variant="secondary"
                icon="refresh"
                onClick={() => {
                  void mic.publish();
                }}
              >
                {t('mic.retry')}
              </Button>
            </div>
          ) : null}
          {sending === 'idle' ? <p class="tm-warning">{t('mic.notSending')}</p> : null}
        </>
      ) : null}
    </Card>
  );
}

/**
 * The longer explanation of a card, folded away so the screen before Start
 * fits on a phone with little scrolling; one tap opens it.
 */
export function MoreHelp({ children }: { children: string }): JSX.Element {
  return (
    <details class="tm-help">
      <summary>{t('help.more')}</summary>
      <p>{children}</p>
    </details>
  );
}

/** The speaker's languages in use, the usual one first; null until the settings have answered. */
function useSpeakerLanguages(): readonly string[] | null {
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  useEffect(() => {
    api
      .settings()
      .then((r) => {
        setCodes(r.settings.speakerLanguagesInUse);
      })
      .catch(() => undefined);
  }, []);
  return codes;
}

/** "română (de obicei), norvegiană": the speaker's languages as one phrase. */
function speakerNames(codes: readonly string[]): string {
  const [usual, ...others] = codes;
  return [usual !== undefined ? t('speaker.usual', { language: languageInTeamLang(usual) }) : '', ...others.map((c) => languageInTeamLang(c))].filter(Boolean).join(', ');
}

/**
 * One line before Start: which language the speaker is expected to use. The
 * list itself is set in Settings ("Limba vorbitorului").
 */
function SpeakerSummary({ codes, inCard = false }: { codes: readonly string[] | null; inCard?: boolean }): JSX.Element | null {
  if (codes === null || codes.length === 0) return null;
  return (
    <p class={inCard ? 'tm-speakerline tm-speakerline--incard' : 'tm-speakerline'}>
      <span>{t('speaker.summary', { languages: speakerNames(codes) })}</span>
      <a class="tm-link" href="/team/settings#speaker">
        {t('speaker.change')}
      </a>
    </p>
  );
}

export interface BeforeProps {
  readonly account: Account;
  readonly languages: readonly EventLanguage[];
  readonly mic: OperatorMic;
  readonly starting: boolean;
  /** The church's name: on a desktop it is the heading of the hero panel. */
  readonly churchName: string;
  /** Desktop layout (from 68rem): the hero panel and three cards in a row. */
  readonly wide: boolean;
  readonly onStart: () => void;
  readonly onLanguages: (codes: readonly string[]) => void;
}

/** The translation languages as chips, with add and remove for the owner. */
function LanguagesCard({ owner, languages, onLanguages, children }: { owner: boolean; languages: readonly EventLanguage[]; onLanguages: (codes: readonly string[]) => void; children?: ComponentChildren }): JSX.Element {
  return (
    <Card title={t('langs.title')} icon="language">
      {languages.length === 0 ? <p class="tm-muted">{t('langs.none')}</p> : null}
      <ul class="tm-chips">
        {languages.map((l) => (
          <li key={l.code} class="tm-chip" lang={l.code}>
            <Flag code={l.code} show={showFlags.value} size="sm" />
            {l.displayName}
            {owner ? (
              <button
                type="button"
                class="tm-chip__remove"
                aria-label={t('langs.remove', { language: l.displayName })}
                onClick={() => {
                  onLanguages(languages.filter((x) => x.code !== l.code).map((x) => x.code));
                }}
              >
                <Icon name="close" size={16} />
              </button>
            ) : null}
          </li>
        ))}
        {owner ? (
          <li class="tm-chips__add">
            <AddLanguage languages={languages} onAdd={(code) => { onLanguages([...languages.map((l) => l.code), code]); }} />
          </li>
        ) : null}
      </ul>
      {!owner ? <p class="tm-muted tm-gap-top">{t('langs.ownerOnly')}</p> : null}
      {children}
      <MoreHelp>{t('langs.note')}</MoreHelp>
    </Card>
  );
}

/** Heights of the faint voice bars behind the hero, as a share of its height. Still: decoration, not a meter. */
const HERO_BARS: readonly number[] = [18, 34, 52, 30, 64, 82, 46, 28, 58, 90, 70, 38, 22, 48, 76, 96, 60, 32, 44, 72, 88, 54, 26, 40, 66, 84, 50, 30, 20, 36];

/**
 * Desktop, before Start: the state, the church, what is ready and what is not
 * (each from the page's real state), and the one action.
 */
function Hero({ churchName, languages, mic, speaker, starting, onStart }: { churchName: string; languages: readonly EventLanguage[]; mic: OperatorMic; speaker: readonly string[] | null; starting: boolean; onStart: () => void }): JSX.Element {
  const micOn = mic.permission.value === 'granted';
  const micReady = micOn && mic.hasSignal.value;
  const facts: readonly { ready: boolean | null; text: string }[] = [
    { ready: micReady, text: micReady ? t('ready.mic.ok') : micOn ? t('ready.mic.silent') : t('ready.mic.off') },
    { ready: languages.length > 0, text: languages.length > 0 ? tCount('languages', languages.length) : t('ready.languages.none') },
    // Not known until the settings answer; the server always names at least the default.
    speaker !== null && speaker.length > 0 ? { ready: true, text: t('speaker.summary', { languages: speakerNames(speaker) }) } : { ready: null, text: t('app.loading') },
  ];
  return (
    <section class="tm-hero" data-theme="dark" aria-labelledby="tm-hero-title">
      <div class="tm-hero__bars" aria-hidden="true">
        {HERO_BARS.map((height, i) => (
          <span key={i} style={{ height: `${String(height)}%` }} />
        ))}
      </div>
      <div class="tm-hero__main">
        <p class="tm-hero__state">
          <span class="tm-hero__dot" aria-hidden="true" />
          {t('state.stopped')}
        </p>
        <h1 class="tm-hero__title" id="tm-hero-title">
          {churchName}
        </h1>
        <ul class="tm-hero__facts">
          {facts.map((fact) => (
            <li key={fact.text} class={fact.ready === false ? 'tm-hero__fact is-warning' : fact.ready === null ? 'tm-hero__fact is-unknown' : 'tm-hero__fact'}>
              {fact.ready !== null ? <Icon name={fact.ready ? 'check' : 'alert'} size={18} /> : null}
              <span>{fact.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div class="tm-hero__action">
        <Button variant="primary" size="lg" icon="play" onClick={onStart} disabled={languages.length === 0 || starting}>
          {t('start.action')}
        </Button>
        <p class="tm-hero__hint">{languages.length === 0 ? t('start.needLanguage') : t('start.hint')}</p>
      </div>
    </section>
  );
}

export function Before({ account, languages, mic, starting, churchName, wide, onStart, onLanguages }: BeforeProps): JSX.Element {
  const owner = account.role === 'owner';
  const speaker = useSpeakerLanguages();
  useEffect(loadShowFlags, []);

  if (wide) {
    return (
      <section class="tm-before tm-before--wide">
        <Hero churchName={churchName} languages={languages} mic={mic} speaker={speaker} starting={starting} onStart={onStart} />
        <div class="tm-before__cards">
          <MicCard mic={mic} live={false} />
          <LanguagesCard owner={owner} languages={languages} onLanguages={onLanguages}>
            <SpeakerSummary codes={speaker} inCard />
          </LanguagesCard>
          <ParticipantLinkCard defaultOpen>
            <MoreHelp>{t('qr.note')}</MoreHelp>
          </ParticipantLinkCard>
        </div>
      </section>
    );
  }

  return (
    <section class="tm-before">
      <MicCard mic={mic} live={false} />

      <SpeakerSummary codes={speaker} />

      <LanguagesCard owner={owner} languages={languages} onLanguages={onLanguages} />

      <div class="tm-start">
        <Button variant="primary" size="lg" block icon="play" onClick={onStart} disabled={languages.length === 0 || starting}>
          {t('start.action')}
        </Button>
        {languages.length === 0 ? <p class="tm-muted">{t('start.needLanguage')}</p> : null}
      </div>

      <ParticipantLinkCard>
        <MoreHelp>{t('qr.note')}</MoreHelp>
      </ParticipantLinkCard>
    </section>
  );
}
