/**
 * Operator, before start (SPEC screen 5; phone-first): the microphone with its
 * level, the translation languages, the large Start button and the permanent QR.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Icon, LevelMeter } from '../ui/index.ts';
import { api, type Account, type EventLanguage, type QrView } from './api.ts';
import type { OperatorMic } from './mic.ts';
import { t, has, languageInTeamLang } from './i18n.ts';
import { errorText } from './TeamApp.tsx';

/** Languages offered under "Add a language". Others can be added by the owner through the API. */
const CANDIDATES = ['ro', 'nb', 'en', 'ru', 'uk', 'pl', 'de', 'fr', 'es', 'it', 'pt', 'ar', 'fa', 'ti', 'am', 'sw', 'so', 'tr', 'hu', 'bg', 'sr', 'lt', 'lv', 'fi', 'sv', 'da', 'nl', 'el', 'hi', 'ur', 'zh', 'vi', 'tl'];

function ownName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code === 'nb' ? 'no' : code);
    if (name !== undefined && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    /* unknown code */
  }
  return code;
}

export function MicCard({ mic, live, speaking }: { mic: OperatorMic; live: boolean; speaking?: string | null }): JSX.Element {
  const permission = mic.permission.value;
  const sending = mic.sending.value;
  return (
    <Card title={t('mic.title')} class="tm-mic">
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
          <LevelMeter level={mic.level.value} label={t('mic.title')} tone={mic.hasSignal.value ? 'ok' : 'accent'} />
          <p class={['tm-status', mic.hasSignal.value ? 'is-ok' : ''].filter(Boolean).join(' ')}>
            <Icon name={mic.hasSignal.value ? 'check' : 'mic'} size={18} />
            {mic.hasSignal.value ? t('mic.signal') : t('mic.noSignal')}
          </p>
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

/** At most this many speaker languages (the server's limit). */
const MAX_SPEAKER_LANGUAGES = 4;

/**
 * "Limba vorbitorului" (audit H10): which languages the preacher speaks, the
 * usual one first. Listeners of that language are told from the start that
 * the speaker already speaks their language; another listed language is
 * followed at once when detected, an unlisted one only after a few seconds.
 * A change applies at once, also during a service.
 */
function SpeakerLanguages({ owner }: { owner: boolean }): JSX.Element {
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [isDefault, setIsDefault] = useState(true);
  const [adding, setAdding] = useState(false);
  const [choice, setChoice] = useState('');
  const [error, setError] = useState<string | null>(null);

  const show = (r: { settings: { speakerLanguages: readonly string[]; speakerLanguagesInUse: readonly string[] } }): void => {
    setCodes(r.settings.speakerLanguagesInUse);
    setIsDefault(r.settings.speakerLanguages.length === 0);
  };
  useEffect(() => {
    api
      .settings()
      .then(show)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);

  const save = (next: readonly string[]): void => {
    setError(null);
    api
      .setSpeakerLanguages(next)
      .then(show)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };

  const list = codes ?? [];
  const available = CANDIDATES.filter((c) => !list.includes(c));
  const picked = available.includes(choice) ? choice : (available[0] ?? '');

  return (
    <Card title={t('speaker.title')}>
      {codes === null ? <p class="tm-muted">{t('app.loading')}</p> : null}
      <ul class="tm-chips">
        {list.map((code, i) => (
          <li key={code} class="tm-chip" lang={code}>
            {i === 0 ? t('speaker.usual', { language: languageInTeamLang(code) }) : languageInTeamLang(code)}
            {owner && list.length > 1 ? (
              <button
                type="button"
                class="tm-chip__remove"
                aria-label={t('langs.remove', { language: languageInTeamLang(code) })}
                onClick={() => {
                  save(list.filter((c) => c !== code));
                }}
              >
                <Icon name="close" size={16} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {owner && !adding && codes !== null && list.length < MAX_SPEAKER_LANGUAGES ? (
        <Button
          variant="ghost"
          icon="plus"
          class="tm-gap-top"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('speaker.add')}
        </Button>
      ) : null}
      {owner && adding ? (
        <form
          class="tm-addlang"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked !== '') save([...list, picked]);
            setAdding(false);
          }}
        >
          <label class="tm-select">
            <span class="tm-select__label">{t('langs.choose')}</span>
            <select
              value={picked}
              onChange={(e) => {
                setChoice(e.currentTarget.value);
              }}
            >
              {available.map((code) => (
                <option key={code} value={code}>
                  {`${ownName(code)} (${languageInTeamLang(code)})`}
                </option>
              ))}
            </select>
          </label>
          <div class="tm-row">
            <Button variant="secondary" type="submit">
              {t('langs.confirm')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setAdding(false);
              }}
            >
              {t('langs.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
      {owner && list.length > 1 ? (
        <Button
          variant="ghost"
          class="tm-gap-top"
          onClick={() => {
            const [first, ...rest] = list;
            if (first !== undefined) save([...rest, first]);
          }}
        >
          {t('speaker.rotate')}
        </Button>
      ) : null}
      <p class="tm-muted tm-gap-top">{isDefault ? t('speaker.noteDefault') : t('speaker.note')}</p>
      {!owner ? <p class="tm-muted tm-gap-top">{t('settings.ownerOnly')}</p> : null}
      {error !== null ? (
        <p class="tm-error tm-gap-top" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

export interface BeforeProps {
  readonly account: Account;
  readonly languages: readonly EventLanguage[];
  readonly mic: OperatorMic;
  readonly starting: boolean;
  readonly onStart: () => void;
  readonly onLanguages: (codes: readonly string[]) => void;
}

export function Before({ account, languages, mic, starting, onStart, onLanguages }: BeforeProps): JSX.Element {
  const owner = account.role === 'owner';
  const [adding, setAdding] = useState(false);
  const available = CANDIDATES.filter((c) => !languages.some((l) => l.code === c));
  const [choice, setChoice] = useState(available[0] ?? '');
  const [qr, setQr] = useState<QrView | null>(null);

  useEffect(() => {
    void api
      .qr()
      .then(setQr)
      .catch(() => undefined);
  }, []);
  // Keep the pending choice valid as languages are added.
  const picked = available.includes(choice) ? choice : (available[0] ?? '');

  return (
    <section class="tm-before">
      <MicCard mic={mic} live={false} />

      <SpeakerLanguages owner={owner} />

      <Card title={t('langs.title')}>
        {languages.length === 0 ? <p class="tm-muted">{t('langs.none')}</p> : null}
        <ul class="tm-chips">
          {languages.map((l) => (
            <li key={l.code} class="tm-chip" lang={l.code}>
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
        </ul>
        {owner && !adding && available.length > 0 ? (
          <Button
            variant="ghost"
            icon="plus"
            class="tm-gap-top"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('langs.add')}
          </Button>
        ) : null}
        {owner && adding ? (
          <form
            class="tm-addlang"
            onSubmit={(e) => {
              e.preventDefault();
              if (picked !== '') onLanguages([...languages.map((l) => l.code), picked]);
              setAdding(false);
            }}
          >
            <label class="tm-select">
              <span class="tm-select__label">{t('langs.choose')}</span>
              <select
                value={picked}
                onChange={(e) => {
                  setChoice(e.currentTarget.value);
                }}
              >
                {available.map((code) => (
                  <option key={code} value={code}>
                    {`${ownName(code)} (${languageInTeamLang(code)})`}
                  </option>
                ))}
              </select>
            </label>
            <div class="tm-row">
              <Button variant="secondary" type="submit">
                {t('langs.confirm')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                }}
              >
                {t('langs.cancel')}
              </Button>
            </div>
          </form>
        ) : null}
        {!owner ? <p class="tm-muted tm-gap-top">{t('langs.ownerOnly')}</p> : null}
        <p class="tm-muted tm-gap-top">{t('langs.note')}</p>
      </Card>

      <div class="tm-start">
        <Button variant="primary" size="lg" block icon="play" onClick={onStart} disabled={languages.length === 0 || starting}>
          {t('start.action')}
        </Button>
        {languages.length === 0 ? <p class="tm-muted">{t('start.needLanguage')}</p> : null}
      </div>

      <Card title={t('qr.title')} class="tm-qr">
        {qr ? (
          <>
            {/* Generated by our own server from the church address; not user input. */}
            <div class="tm-qr__code" role="img" aria-label={t('qr.alt', { address: qr.address })} dangerouslySetInnerHTML={{ __html: qr.svg }} />
            <div class="tm-qr__text">
              <p class="tm-address">{qr.address}</p>
              <p class="tm-muted">{t('qr.note')}</p>
              <a class="sv-btn sv-btn--secondary sv-btn--md tm-gap-top" href="/team/qr">
                <Icon name="print" size={20} />
                <span>{t('qr.print')}</span>
              </a>
            </div>
          </>
        ) : (
          <p class="tm-muted">{t('app.loading')}</p>
        )}
      </Card>
    </section>
  );
}
