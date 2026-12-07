/**
 * The listener screens (SPEC screens 1–4 and "Starting soon"). They are
 * presentational: every label comes from `t` in the chosen language, and all
 * actions are handed in by the orchestrator (ListenerApp). After a language is
 * chosen nothing here renders Romanian or English to someone who chose otherwise
 * — the whole bundle is the chosen language.
 */
import type { JSX } from 'preact';
import { Button, RoundButton, Pill, Switch, VoiceBars, Icon } from '../ui/index.ts';
import { t, bundle } from './i18n.ts';
import * as S from './state.ts';
import type { EventLanguage } from './api.ts';

const CHOOSE_PROMPT = 'Velg språk / Choose language / Alege limba / Выберите язык';

function DeviceChip(): JSX.Element | null {
  const code = S.deviceCode.value;
  if (code === null) return null;
  return <span class="lv-device">{t('device.phone', { code })}</span>;
}

export interface ChooseProps {
  readonly languages: readonly EventLanguage[];
  readonly remembered: string | null;
  readonly preselect: string | null;
  readonly onChoose: (code: string) => void;
}

export function ChooseLanguage({ languages, remembered, preselect, onChoose }: ChooseProps): JSX.Element {
  const ordered = [...languages].sort((a, b) => {
    const rank = (c: string) => (c === remembered ? 0 : c === preselect ? 1 : 2);
    return rank(a.code) - rank(b.code);
  });
  const churchName = S.church.value?.church.name ?? '';
  return (
    <main class="lv lv--choose">
      <h1 class="lv-church">{churchName}</h1>
      <p class="lv-multiprompt">{CHOOSE_PROMPT}</p>
      <div class="lv-langs">
        {ordered.map((lang) => {
          const highlighted = lang.code === remembered || (remembered === null && lang.code === preselect);
          return (
            <button
              key={lang.code}
              type="button"
              class={['lv-lang', highlighted ? 'is-highlighted' : ''].filter(Boolean).join(' ')}
              lang={lang.code}
              dir={lang.dir}
              onClick={() => {
                onChoose(lang.code);
              }}
            >
              <span class="lv-lang__name">{lang.nativeName}</span>
              <span class="lv-lang__line">{lang.listenLine}</span>
            </button>
          );
        })}
      </div>
      <p class="lv-note">{t('choose.headsetNote')}</p>
      <DeviceChip />
    </main>
  );
}

export interface WaitingProps {
  readonly onChangeLanguage: () => void;
  readonly onDismissMessage: () => void;
}
export function Waiting({ onChangeLanguage, onDismissMessage }: WaitingProps): JSX.Element {
  return (
    <main class="lv lv--waiting">
      <h1 class="lv-church">{S.church.value?.church.name ?? ''}</h1>
      <div class="lv-waiting-body">
        <h2 class="lv-heading">{t('waiting.heading')}</h2>
        <p class="lv-note">{t('waiting.note')}</p>
      </div>
      <div class="lv-foot">
        <Pill icon="language" onClick={onChangeLanguage}>
          {languageName()}
        </Pill>
        <DeviceChip />
      </div>
      <TeamMessage onDismiss={onDismissMessage} />
      {S.banner.value !== null ? <QuickSignal text={S.banner.value.text} /> : null}
    </main>
  );
}

/**
 * A message from the team, with one large button. Typed messages arrive already
 * in this language; built-in ones are worded from this language's strings. For
 * "start the sound" the button itself starts it — the team cannot do that
 * remotely, so this is their tool.
 */
function TeamMessage({ onDismiss }: { onDismiss: () => void }): JSX.Element | null {
  const message = S.operatorMessage.value;
  if (message === null) return null;
  const presetKey: Record<string, string> = { 'start-audio': 'msg.startAudio', volume: 'msg.volume', headphones: 'msg.headphones' };
  const key = message.preset !== null ? presetKey[message.preset] : undefined;
  const text = message.text ?? (key !== undefined ? t(key) : '');
  if (text === '') return null;
  return (
    <div class="lv-teammsg" role="alertdialog" aria-labelledby="lv-teammsg-label" aria-describedby="lv-teammsg-text">
      <p class="lv-teammsg__label" id="lv-teammsg-label">
        <Icon name="alert" size={18} /> {t('msg.fromTeam')}
      </p>
      <p class="lv-teammsg__text" id="lv-teammsg-text">
        {text}
      </p>
      <Button variant="primary" size="lg" block onClick={onDismiss}>
        {message.preset === 'start-audio' ? t('audio.tapToHear') : t('msg.ok')}
      </Button>
    </div>
  );
}

function languageName(): string {
  const code = S.language.value;
  const found = S.church.value?.languages.find((l) => l.code === code);
  return found?.nativeName ?? code ?? '';
}

export interface ListenProps {
  readonly onTogglePlay: () => void;
  readonly onTapToHear: () => void;
  readonly onChangeLanguage: () => void;
  readonly onToggleText: (on: boolean) => void;
  readonly onToggleSongVoice: (on: boolean) => void;
  readonly onProblem: () => void;
  readonly onDismissMessage: () => void;
}

export function Listen(props: ListenProps): JSX.Element {
  const running = S.service.value?.running ?? false;
  const playing = S.playing.value;
  const langState = S.currentLanguageState();
  const muted = langState?.muted ?? false;
  const source = S.service.value?.source ?? null;

  return (
    <main class="lv lv--listen">
      <header class="lv-top">
        <h1 class="lv-church">{S.church.value?.church.name ?? ''}</h1>
        {running ? (
          <span class="lv-live">
            <span class="lv-live__dot" aria-hidden="true" />
            {t('live')}
          </span>
        ) : null}
      </header>

      <Pill icon="language" class="lv-langpill" onClick={props.onChangeLanguage}>
        {languageName()}
      </Pill>

      {S.song.value ? <Song /> : <SpeakingArea muted={muted} source={source} playing={playing} />}

      {S.awaitingTap.value ? (
        <Button variant="primary" size="lg" block class="lv-taphear" onClick={props.onTapToHear}>
          {t('audio.tapToHear')}
        </Button>
      ) : (
        <div class="lv-player">
          <RoundButton icon={playing ? 'pause' : 'play'} label={playing ? t('listen.pause') : t('listen.play')} onClick={props.onTogglePlay} />
        </div>
      )}

      {S.weakConnection.value ? (
        <p class="lv-weak">{S.lowBandwidth.value ? t('lowBandwidth.on') : ''}</p>
      ) : null}

      {S.showText.value ? <Transcript /> : null}

      <div class="lv-switches">
        <Switch checked={S.showText.value} onChange={props.onToggleText} label={t('listen.showText')} />
        <Switch checked={S.songVoice.value} onChange={props.onToggleSongVoice} label={t('listen.voiceAtSongs')} />
      </div>

      <p class="lv-note">{t('listen.screenStaysOn')}</p>

      <div class="lv-foot">
        <DeviceChip />
        <Button variant="outline" icon="alert" onClick={props.onProblem} disabled={S.problemSent.value}>
          {S.problemSent.value ? t('problem.sent') : t('action.haveProblem')}
        </Button>
      </div>

      <TeamMessage onDismiss={props.onDismissMessage} />
      {S.banner.value !== null ? <QuickSignal text={S.banner.value.text} /> : null}
    </main>
  );
}

function SpeakingArea({ muted, source, playing }: { muted: boolean; source: string | null; playing: boolean }): JSX.Element {
  return (
    <section class="lv-speaking">
      <VoiceBars active={playing && !muted} size="lg" />
      <h2 class="lv-heading">{playing && !muted ? t('listen.heading.on') : t('listen.heading.off')}</h2>
      {muted ? (
        <>
          <p class="lv-speakingline">{t('listen.yourLanguage')}</p>
          {S.sourceText.value ? <p class="lv-sourcetext">{S.sourceText.value}</p> : null}
        </>
      ) : (
        // Until the engine has recognised the speaker's language there is nothing true to say.
        source !== null && <p class="lv-speakingline">{t('listen.speakingNow', { language: sourceName(source) })}</p>
      )}
    </section>
  );
}

/**
 * The speaker's language, named in the listener's own language ("norvegiană",
 * "норвежский") by the browser's own language data; the language's name in
 * itself is the fallback.
 */
function sourceName(source: string | null): string {
  if (source === null) return '';
  const base = source.toLowerCase().split('-')[0] ?? source;
  try {
    // Bokmål is simply "Norwegian" to someone following a service.
    const named = new Intl.DisplayNames([bundle.value?.lang ?? 'en'], { type: 'language' }).of(base === 'nb' ? 'no' : base);
    if (named !== undefined && named !== base) return named;
  } catch {
    /* an unknown code: fall through */
  }
  const found = S.church.value?.languages.find((l) => l.code === base);
  return found?.nativeName ?? base;
}

function Transcript(): JSX.Element {
  return (
    <section class="lv-transcript" lang={S.language.value ?? undefined} dir={bundle.value?.dir ?? 'ltr'}>
      <p class="lv-transcript__text">{S.transcript.value}</p>
    </section>
  );
}

function Song(): JSX.Element {
  const s = S.song.value;
  if (!s) return <></>;
  return (
    <section class="lv-song">
      <p class="lv-song__label">
        <Icon name="note" size={18} /> {t('song.label')}
      </p>
      <h2 class="lv-song__title">{s.title}</h2>
      <p class="lv-song__section">{s.section}</p>
      <p class="lv-song__text" lang={S.language.value ?? undefined}>
        {s.text}
      </p>
      {s.nextLabel !== null ? <p class="lv-song__next">{t('song.next', { section: s.nextLabel })}</p> : null}
    </section>
  );
}

function QuickSignal({ text }: { text: string }): JSX.Element {
  return (
    <div class="lv-signal" role="alert">
      <p class="lv-signal__text">{text}</p>
    </div>
  );
}
