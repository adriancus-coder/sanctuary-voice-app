/**
 * The listener screens (SPEC screens 1–4 and "Starting soon"). They are
 * presentational: every label comes from `t` in the chosen language, and all
 * actions are handed in by the orchestrator (ListenerApp). After a language is
 * chosen nothing here renders Romanian or English to someone who chose otherwise
 * — the whole bundle is the chosen language.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { READING_STEP_MIN, READING_STEP_MAX, readingSizeRem, readingHyphenates } from '../../../src/lib/reading-size.ts';
import { Balance, Button, RoundButton, Pill, Switch, VoiceBars, Icon, BrandMark, Flag, type IconName } from '../ui/index.ts';
import { t, bundle } from './i18n.ts';
import * as S from './state.ts';
import { isNativeApp } from '../native.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { InstallCard } from './InstallCard.tsx';
import { NextProgram } from './NextProgram.tsx';
import { NotifyCard } from './NotifyCard.tsx';
import type { EventLanguage } from './api.ts';

/** Only when the church's languages are not known (yet): the four the app started with. */
const CHOOSE_PROMPT_FALLBACK = 'Velg språk / Choose language / Alege limba / Выберите язык';

/**
 * "Choose language" once in each of the church's languages, in the church's
 * order, each part marked with its own language and direction so it is set in
 * the right script and read aloud correctly. Two languages that fall back to
 * the same words (English for a language still being translated) say it once.
 */
function ChoosePrompt({ languages }: { languages: readonly EventLanguage[] }): JSX.Element {
  const seen = new Set<string>();
  const parts = languages.filter((l) => {
    const line = (l.chooseLine ?? '').trim();
    if (line === '' || seen.has(line)) return false;
    seen.add(line);
    return true;
  });
  if (parts.length === 0) return <p class="lv-multiprompt">{CHOOSE_PROMPT_FALLBACK}</p>;
  return (
    <p class="lv-multiprompt">
      {parts.map((l, i) => (
        <span key={l.code}>
          {i > 0 ? ' / ' : null}
          <span class="lv-multiprompt__part" lang={l.code} dir={l.dir}>
            {l.chooseLine}
          </span>
        </span>
      ))}
    </p>
  );
}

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

/** On an Android phone's browser, when the team has published the app: where to get it. */
function AndroidAppLink(): JSX.Element | null {
  const url = S.church.value?.androidApkUrl;
  if (url === undefined || url === null || isNativeApp() || !/Android/i.test(navigator.userAgent)) return null;
  return (
    <a class="lv-applink" href={url}>
      {t('app.android')}
    </a>
  );
}

export function ChooseLanguage({ languages, remembered, preselect, onChoose }: ChooseProps): JSX.Element {
  // The order is settled when the screen opens: a tapped tile lights up where it is instead of jumping to the front.
  const [first] = useState(remembered);
  /** The language tapped, while the server is being asked for it. */
  const [asked, setAsked] = useState<string | null>(null);
  const ordered = [...languages].sort((a, b) => {
    const rank = (c: string) => (c === first ? 0 : c === preselect ? 1 : 2);
    return rank(a.code) - rank(b.code);
  });
  const churchName = S.church.value?.church.name ?? '';
  // "Arată steaguri la limbi": off (or a language with no sensible flag) shows the code instead.
  const showFlags = S.church.value?.showFlags !== false;
  return (
    <main class="lv lv--choose">
      <header class="lv-brand">
        <BrandMark size={44} />
        <div class="lv-brand__text">
          <h1 class="lv-church">{churchName}</h1>
          {S.service.value?.running === true ? (
            <span class="lv-livepill">
              <span class="lv-live__dot" aria-hidden="true" />
              {t('live')}
            </span>
          ) : null}
        </div>
      </header>
      <ChoosePrompt languages={languages} />
      <div class="lv-langs">
        {ordered.map((lang) => {
          const highlighted = lang.code === remembered || (remembered === null && lang.code === preselect);
          return (
            <button
              key={lang.code}
              type="button"
              aria-busy={asked === lang.code}
              class={['lv-lang', highlighted ? 'is-highlighted' : '', asked === lang.code ? 'is-asked' : ''].filter(Boolean).join(' ')}
              lang={lang.code}
              dir={lang.dir}
              onClick={() => {
                setAsked(lang.code);
                onChoose(lang.code);
              }}
            >
              {/* The flag is decoration; the language's own name below is the label. The remembered one also shows headphones. */}
              <span class="lv-lang__top" aria-hidden="true">
                <Flag code={lang.code} show={showFlags} />
                {highlighted ? (
                  <span class="lv-lang__chosen">
                    <Icon name="headphones" size={18} />
                  </span>
                ) : null}
              </span>
              <span class="lv-lang__name">{lang.nativeName}</span>
              <span class="lv-lang__line">{lang.listenLine}</span>
            </button>
          );
        })}
      </div>
      <NextProgram />
      <div class="lv-hint">
        <span class="lv-tileicon" aria-hidden="true">
          <Icon name="headphones" size={22} />
        </span>
        <p class="lv-note">{t('choose.headsetNote')}</p>
      </div>
      <InstallCard />
      <DeviceChip />
      <AndroidAppLink />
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
      <header class="lv-brand">
        <BrandMark size={44} />
        <div class="lv-brand__text">
          <h1 class="lv-church">{S.church.value?.church.name ?? ''}</h1>
        </div>
      </header>
      <div class="lv-waiting-body">
        <h2 class="lv-heading">{t('waiting.none')}</h2>
        <p class="lv-note">{t(S.dayLimit.value ? 'waiting.dayLimit' : 'waiting.note')}</p>
        <NextProgram />
        <NotifyCard />
      </div>
      <InstallCard />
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
  const [message, leaving] = useLeaving(S.operatorMessage.value);
  if (message === null) return null;
  const presetKey: Record<string, string> = { 'start-audio': 'msg.startAudio', volume: 'msg.volume', headphones: 'msg.headphones' };
  const key = message.preset !== null ? presetKey[message.preset] : undefined;
  const text = message.text ?? (key !== undefined ? t(key) : '');
  if (text === '') return null;
  return (
    <Sheet class="lv-teammsg" labelledBy="lv-teammsg-label" describedBy="lv-teammsg-text" focusKey={text} leaving={leaving}>
      <p class="lv-teammsg__label" id="lv-teammsg-label">
        <Icon name="alert" size={18} /> {t('msg.fromTeam')}
      </p>
      <p class="lv-teammsg__text" id="lv-teammsg-text">
        {text}
      </p>
      <Button variant="primary" size="lg" block onClick={onDismiss}>
        {message.preset === 'start-audio' ? t('audio.tapToHear') : t('msg.ok')}
      </Button>
    </Sheet>
  );
}

/** How long a message takes to leave; the same as `lv-teammsg-out` in listener.css. */
const LEAVE_MS = 200;

/** Keeps the last value for the moment it takes to leave the screen: [what to show, whether it is leaving]. */
function useLeaving<T>(value: T | null): readonly [T | null, boolean] {
  const [last, setLast] = useState<T | null>(value);
  useEffect(() => {
    if (value !== null) {
      setLast(value);
      return;
    }
    const timer = setTimeout(
      () => {
        setLast(null);
      },
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  return [value ?? last, value === null];
}

/**
 * The raised sheet a team message or the headphones question stands in. While
 * it is open the keyboard / screen-reader focus is on its first button (a new
 * message moves it there again), and when it closes focus goes back to where
 * the person was, instead of being lost at the top of the page. It leaves the
 * way it came; meanwhile it takes no taps. `dim`: the screen behind steps back,
 * for a question that has to be answered first.
 */
function Sheet({ class: className, labelledBy, describedBy, focusKey, leaving, dim, children }: { class: string; labelledBy: string; describedBy: string; focusKey: string; leaving: boolean; dim?: boolean; children: ComponentChildren }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (leaving) return;
    const returnTo = document.activeElement;
    return () => {
      const active = document.activeElement;
      const free = active === null || active === document.body || box.current?.contains(active) === true;
      if (free && returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [leaving]);
  useEffect(() => {
    if (!leaving) box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [focusKey, leaving]);
  return (
    <>
      {dim === true ? <div class={leaving ? 'lv-dim is-leaving' : 'lv-dim'} /> : null}
      <div class={leaving ? `${className} is-leaving` : className} ref={box} role="alertdialog" inert={leaving} aria-labelledby={labelledBy} aria-describedby={describedBy}>
        {children}
      </div>
    </>
  );
}

/**
 * A browser, the church asks for headphones, and the person pressed play: the
 * sound starts only after "Am căștile puse". (The browser cannot see the
 * headphones, so this is the person's word, not a measurement.)
 */
function ConfirmHeadphones({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }): JSX.Element | null {
  const [asking, leaving] = useLeaving(S.askingHeadphones.value ? true : null);
  if (asking === null) return null;
  return (
    <Sheet dim leaving={leaving} class="lv-teammsg lv-hpconfirm" labelledBy="lv-hp-title" describedBy="lv-hp-text" focusKey="headphones">
      <p class="lv-teammsg__label" id="lv-hp-title">
        <Icon name="headphones" size={18} /> {t('headphones.confirmTitle')}
      </p>
      <p class="lv-teammsg__text" id="lv-hp-text">
        {t('headphones.confirmBody')}
      </p>
      <Button variant="primary" size="lg" block onClick={onConfirm}>
        {t('headphones.confirm')}
      </Button>
      <Button variant="ghost" block onClick={onCancel}>
        {t('problem.cancel')}
      </Button>
    </Sheet>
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
  /** "Muzica din sală la cântări": the original sound at songs, where the church sends it. */
  readonly onToggleSongOriginal: (on: boolean) => void;
  /** The balance between the music and the voice at songs. */
  readonly onSongBalance: (value: number) => void;
  /** "Citește din nou" on the lyrics card. */
  readonly onReadSongAgain: () => void;
  readonly onTextSize: (step: number) => void;
  readonly onProblem: () => void;
  readonly onDismissMessage: () => void;
  readonly onConfirmHeadphones: () => void;
  readonly onCancelHeadphones: () => void;
}

/** While the audio room is down and being rejoined, say so: otherwise the person only notices silence. */
function AudioBreak(): JSX.Element | null {
  if (S.audioLink.value === 'connected') return null;
  return (
    <p class="lv-audiobreak" role="status">
      {t('audio.reconnecting')}
    </p>
  );
}

/**
 * The one line that says how the sound is doing: live, or reconnecting. It
 * replaces the separate "sound interrupted" banner so the state always sits in
 * the same place, under the church's name.
 */
function LiveState({ running }: { running: boolean }): JSX.Element | null {
  const broken = S.audioLink.value !== 'connected';
  if (!running && !broken) return null;
  return (
    <p class={broken ? 'lv-state is-reconnecting' : 'lv-state'} role="status">
      <span class="lv-live__dot" aria-hidden="true" />
      {broken ? t('audio.reconnecting') : t('live')}
    </p>
  );
}

/**
 * The state of the play / stop control, worked out in one place for the large
 * button and for the small one in the reading bar, so the two can never
 * follow different rules.
 */
interface PlayState {
  /** The installed app keeps the sound off until headphones are connected: there is nothing to press. */
  readonly held: boolean;
  /** The sound was asked for but the phone wants a tap before it plays. */
  readonly awaiting: boolean;
  /** Translated sound is coming out now: the only time the voice bars move. */
  readonly sounding: boolean;
}
function playState(muted: boolean): PlayState {
  const held = S.heldForHeadphones.value;
  const awaiting = !held && S.awaitingTap.value;
  return { held, awaiting, sounding: S.playing.value && !awaiting && !muted };
}

/** The play / stop button itself, large or small. Null while the sound is held for headphones. */
function PlayButton({ state, small, onTogglePlay, onTapToHear }: { state: PlayState; small?: boolean; onTogglePlay: () => void; onTapToHear: () => void }): JSX.Element | null {
  if (state.held) return null;
  const playing = S.playing.value;
  return (
    <RoundButton
      {...(small === true ? { class: 'lv-readbar__play' } : {})}
      icon={playing && !state.awaiting ? 'pause' : 'play'}
      label={state.awaiting ? t('audio.tapToHear') : playing ? t('listen.pause') : t('listen.play')}
      onClick={state.awaiting ? onTapToHear : onTogglePlay}
    />
  );
}

export function Listen(props: ListenProps): JSX.Element {
  const running = S.service.value?.running ?? false;
  const playing = S.playing.value;
  const langState = S.currentLanguageState();
  const muted = langState?.muted ?? false;
  const source = S.service.value?.source ?? null;

  if (S.showText.value) return <Read {...props} running={running} muted={muted} />;

  const state = playState(muted);
  const { held, awaiting } = state;
  const control = held ? null : <PlayButton state={state} onTogglePlay={props.onTogglePlay} onTapToHear={props.onTapToHear} />;

  return (
    <main class="lv lv--listen">
      <header class="lv-brand">
        <BrandMark size={44} />
        <div class="lv-brand__text">
          <h1 class="lv-church">{S.church.value?.church.name ?? ''}</h1>
          <Pill icon="language" class="lv-langpill" onClick={props.onChangeLanguage}>
            {languageName()}
          </Pill>
        </div>
      </header>

      <div class="lv-hero">
        <LiveState running={running} />
        {S.song.value ? (
          <>
            <Song {...props} />
            {control !== null ? <div class="lv-player">{control}</div> : null}
          </>
        ) : (
          <SpeakingArea muted={muted} source={source} playing={playing && !awaiting} pausedNote={S.pausedNote()} awaiting={awaiting} control={control} />
        )}
        {held ? <HeadphonesNotice /> : null}

        {S.weakConnection.value ? (
          <p class="lv-weak" role="status">
            {S.lowBandwidth.value ? t('lowBandwidth.on') : t('weak.note')}
          </p>
        ) : null}
      </div>

      {S.song.value ? null : (
        <LiveText
          onOpen={() => {
            props.onToggleText(true);
          }}
        />
      )}

      {/* During a song the "voice for songs" choice sits right under the lyrics. */}
      <OptionRows {...props} songRow={S.song.value === null} />

      <InstallCard />

      <p class="lv-note lv-screennote">{t('listen.screenStaysOn')}</p>

      {/* The phone's code and the way to help, always in reach at the bottom. */}
      <footer class="lv-bottombar">
        <PhoneAndHelp onProblem={props.onProblem} />
      </footer>

      <TeamMessage onDismiss={props.onDismissMessage} />
      <ConfirmHeadphones onConfirm={props.onConfirmHeadphones} onCancel={props.onCancelHeadphones} />
      {S.banner.value !== null ? <QuickSignal text={S.banner.value.text} /> : null}
    </main>
  );
}

/**
 * The choices under the player: text and the voice at songs. The
 * reading screen shows the same rows behind "Opțiuni", with the way to
 * another language added, since that screen has no language pill.
 */
function OptionRows(props: ListenProps & { songRow: boolean; languageRow?: boolean }): JSX.Element {
  return (
    <div class="lv-switches">
      <OptionRow icon="text">
        <Switch checked={S.showText.value} onChange={props.onToggleText} label={t('listen.showText')} />
      </OptionRow>
      {props.songRow ? (
        <OptionRow icon="note">
          <Switch checked={S.songVoice.value} onChange={props.onToggleSongVoice} label={t('listen.voiceAtSongs')} />
        </OptionRow>
      ) : null}
      {S.service.value?.songOriginal === true ? (
        <OptionRow icon="volume">
          <SongOriginal {...props} />
        </OptionRow>
      ) : null}
      {props.languageRow === true ? (
        <OptionRow icon="language">
          <div class="lv-voice">
            <span class="lv-voice__label">{t('choose.prompt')}</span>
            <div class="lv-voice__options">
              <Pill onClick={props.onChangeLanguage}>{languageName()}</Pill>
            </div>
          </div>
        </OptionRow>
      ) : null}
    </div>
  );
}

/** The phone's code and "Am o problemă". */
function PhoneAndHelp({ onProblem }: { onProblem: () => void }): JSX.Element {
  return (
    <>
      {S.deviceCode.value !== null ? (
        <span class="lv-phonechip">
          <Icon name="phone" size={18} />
          <DeviceChip />
        </span>
      ) : (
        <span />
      )}
      <Button variant="outline" icon="alert" onClick={onProblem} aria-haspopup="dialog">
        {t('action.haveProblem')}
      </Button>
    </>
  );
}

/**
 * "Opțiuni" on the reading screen: everything that is not the text or the
 * play button, in one sheet, so none of it takes reading space. The same rows
 * and the same footer as on the listening screen.
 */
function Options({ onClose, ...props }: ListenProps & { onClose: () => void }): JSX.Element {
  return (
    <BottomSheet
      class="lv-options"
      titleId="lv-options-title"
      title={t('read.options')}
      onClosed={onClose}
      closeBeside
      start={
        <span class="lv-help__icon lv-help__icon--mark" aria-hidden="true">
          <Icon name="settings" />
        </span>
      }
    >
      {(close) => (
        <>
          <OptionRows {...props} songRow languageRow />
          <p class="lv-note lv-screennote">{t('listen.screenStaysOn')}</p>
          <div class="lv-options__foot">
            <PhoneAndHelp
              onProblem={() => {
                // The help rises over the options while they leave.
                props.onProblem();
                close();
              }}
            />
          </div>
        </>
      )}
    </BottomSheet>
  );
}

/** The one control that opens "Opțiuni"; where there is no room for the word, the picture alone. */
function OptionsButton({ open, onOpen }: { open: boolean; onOpen: () => void }): JSX.Element {
  return (
    <Button variant="outline" icon="settings" class="lv-optionsbtn" aria-haspopup="dialog" aria-expanded={open} aria-label={t('read.options')} onClick={onOpen}>
      {t('read.options')}
    </Button>
  );
}

/** One row of the options card: its picture, then the control. */
function OptionRow({ icon, children }: { icon: IconName; children: ComponentChildren }): JSX.Element {
  return (
    <div class="lv-option">
      <span class="lv-tileicon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <div class="lv-option__control">{children}</div>
    </div>
  );
}

/**
 * The newest translated text, in a card under the player, for a glance without
 * leaving the screen: the last finished sentence or two and, in amber, what is
 * arriving now. Tapping it opens the reading screen. Nothing shows until text
 * has arrived.
 */
function LiveText({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const flow = S.transcript.value;
  const recent = flow.paragraphs.slice(-2);
  const now = flow.progress?.text ?? '';
  if (recent.length === 0 && now === '') return null;
  return (
    <button type="button" class="lv-livetext" onClick={onOpen}>
      <span class="lv-livetext__title">
        <Icon name="text" size={18} />
        {t('read.area')}
      </span>
      <span class="lv-livetext__body" lang={S.language.value ?? undefined}>
        <span class="lv-livetext__flow">
          {recent.map((p, i) => (
            <span key={i} class="lv-livetext__done">
              {p.text}{' '}
            </span>
          ))}
          {now !== '' ? <span class="lv-livetext__now">{now}</span> : null}
        </span>
      </span>
    </button>
  );
}

/**
 * The installed app without headphones: this stands where the play control
 * was. There is nothing to press; connecting headphones is the action.
 */
function HeadphonesNotice(): JSX.Element {
  return (
    <div class="lv-headphones" role="status">
      <Icon name="headphones" />
      <p class="lv-headphones__line">{t('headphones.connect')}</p>
      {S.wantSound.value ? <p class="lv-note">{t('headphones.resumes')}</p> : null}
    </div>
  );
}

function SpeakingArea({
  muted,
  source,
  playing,
  pausedNote,
  awaiting,
  control,
}: {
  muted: boolean;
  source: string | null;
  playing: boolean;
  /** Why nothing is being translated for this phone, when it is not. */
  pausedNote: string | null;
  awaiting: boolean;
  control: JSX.Element | null;
}): JSX.Element {
  const moving = playing && !muted && (pausedNote === null || pausedNote === 'listen.waitingPlace');
  return (
    <section class="lv-speaking">
      {/* The play control in the middle of the voice: bars on both sides move only while the translation plays. */}
      <div class={moving ? 'lv-stage is-playing' : 'lv-stage'}>
        <VoiceBars active={moving} count={9} />
        {control ?? <span class="lv-stage__gap" />}
        <span class="lv-stage__mirror">
          <VoiceBars active={moving} count={9} />
        </span>
      </div>
      <h2 class="lv-heading">{playing && !muted ? t('listen.heading.on') : t('listen.heading.off')}</h2>
      {awaiting ? <p class="lv-taphint">{t('audio.tapToHear')}</p> : null}
      {pausedNote !== null ? (
        <p class="lv-speakingline" role="status">
          {t(pausedNote)}
        </p>
      ) : null}
      {muted ? (
        <>
          <p class="lv-speakingline">{t('listen.yourLanguage')}</p>
          {latestText(S.sourceFlow.value) !== '' ? <p class="lv-sourcetext">{latestText(S.sourceFlow.value)}</p> : null}
        </>
      ) : (
        // Until the engine has recognised the speaker's language there is nothing true to say.
        source !== null &&
        (pausedNote === null || pausedNote === 'listen.waitingPlace') && (
          <p class="lv-speakerpill">
            <Icon name="mic" size={16} />
            <span>{t('listen.speakingNow', { language: sourceName(source) })}</span>
          </p>
        )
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

/** The newest text of a flow: what is being said now, else the last finished paragraph. */
function latestText(flow: S.TextFlow): string {
  return flow.progress?.text ?? flow.paragraphs[flow.paragraphs.length - 1]?.text ?? '';
}

/**
 * Listen and read (SPEC screen 3). With text on, the text is the screen: it
 * takes all the height between a one-line header and a compact bar, earlier
 * paragraphs dimmer, the current one white, what has only just arrived in
 * amber. The bar holds the small play / stop button, a few voice bars and the
 * language; everything else is behind "Opțiuni".
 */
function Read(props: ListenProps & { running: boolean; muted: boolean }): JSX.Element {
  const { muted } = props;
  const size = S.textSize.value;
  const state = playState(muted);
  const pausedNote = S.pausedNote();
  const [options, setOptions] = useState(false);
  return (
    <main class={readingHyphenates(size) ? 'lv lv--read is-hyphenated' : 'lv lv--read'} style={{ '--lv-read-size': `${String(readingSizeRem(size))}rem` }}>
      <header class="lv-readhead">
        <BrandMark size={32} />
        <div class="lv-readhead__text">
          <h1 class="lv-church">{S.church.value?.church.name ?? ''}</h1>
          {props.running ? (
            <p class="lv-readhead__live">
              <span class="lv-live__dot" aria-hidden="true" />
              {t('live')}
            </p>
          ) : null}
        </div>
        <div class="lv-sizer">
          <button
            type="button"
            class="lv-sizebtn"
            aria-label={t('read.smaller')}
            disabled={size <= READING_STEP_MIN}
            onClick={() => {
              props.onTextSize(-1);
            }}
          >
            <span aria-hidden="true">A</span>
          </button>
          <button
            type="button"
            class="lv-sizebtn lv-sizebtn--larger"
            aria-label={t('read.larger')}
            disabled={size >= READING_STEP_MAX}
            onClick={() => {
              props.onTextSize(1);
            }}
          >
            <span aria-hidden="true">A</span>
          </button>
        </div>
      </header>

      <AudioBreak />

      {S.song.value ? (
        <div class="lv-readarea">
          <Song reading {...props} />
        </div>
      ) : (
        <Flow flow={muted ? S.sourceFlow.value : S.transcript.value} note={muted ? t('listen.yourLanguage') : null} />
      )}

      <footer class="lv-readbar">
        {/* What the person has to do before there is sound, said in words above the button. */}
        {pausedNote !== null ? (
          <p class="lv-readbar__notice" role="status">
            {t(pausedNote)}
          </p>
        ) : null}
        {state.awaiting ? <p class="lv-readbar__notice">{t('audio.tapToHear')}</p> : null}
        {state.held ? (
          <p class="lv-readbar__notice" role="status">
            {t('headphones.connect')}
            {S.wantSound.value ? ` ${t('headphones.resumes')}` : ''}
          </p>
        ) : null}
        <div class="lv-readbar__row">
          {state.held ? (
            // Nothing to press: connecting headphones is what brings the sound.
            <span class="lv-readbar__headphones">
              <Icon name="headphones" />
            </span>
          ) : (
            <PlayButton state={state} small onTogglePlay={props.onTogglePlay} onTapToHear={props.onTapToHear} />
          )}
          <VoiceBars active={state.sounding} size="sm" count={5} />
          <span class="lv-readbar__lang" lang={S.language.value ?? undefined}>
            {languageName()}
          </span>
          <OptionsButton
            open={options}
            onOpen={() => {
              setOptions(true);
            }}
          />
        </div>
      </footer>

      {options ? (
        <Options
          {...props}
          onClose={() => {
            setOptions(false);
          }}
        />
      ) : null}
      <TeamMessage onDismiss={props.onDismissMessage} />
      <ConfirmHeadphones onConfirm={props.onConfirmHeadphones} onCancel={props.onCancelHeadphones} />
      {S.banner.value !== null ? <QuickSignal text={S.banner.value.text} /> : null}
    </main>
  );
}

function Flow({ flow, note }: { flow: S.TextFlow; note: string | null }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  /** Follow the newest text unless the person scrolled up to re-read something. */
  const follow = useRef(true);
  /** The person is reading back: offer the way down to the new text. */
  const [away, setAway] = useState(false);
  /** Scroll events caused by the text re-flowing (a new text size), not by the person. */
  const settling = useRef(false);
  const size = S.textSize.value;
  const progress = flow.progress;
  const last = flow.paragraphs[flow.paragraphs.length - 1];

  function toEnd(): void {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  // New text: stay with it while following.
  useLayoutEffect(() => {
    if (follow.current) toEnd();
  }, [flow]);

  // A new text size re-flows everything. The decision to follow was made before
  // the change; the scroll events the re-flow fires must not overturn it.
  useLayoutEffect(() => {
    if (!follow.current) return;
    settling.current = true;
    toEnd();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (follow.current) toEnd();
        settling.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      settling.current = false;
    };
  }, [size]);

  function jumpToNew(): void {
    const el = box.current;
    if (!el) return;
    follow.current = true;
    setAway(false);
    // At once, not smoothly: a long way back would otherwise still be scrolling
    // (and not following) when the next words arrive.
    el.scrollTop = el.scrollHeight;
  }

  // The reading area itself changes size: the phone is turned, a line appears
  // above or under it ("reconnecting", "tap here to hear"). While following,
  // the live line must still be the one in view afterwards.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (follow.current) toEnd();
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
    };
  }, []);

  // The reading font is fetched when the first words need it, and re-flows
  // them when it arrives: whenever a font finishes loading, go to the end again.
  useEffect(() => {
    let live = true;
    const settle = (): void => {
      if (live && follow.current) toEnd();
    };
    void document.fonts.ready.then(settle);
    document.fonts.addEventListener('loadingdone', settle);
    return () => {
      live = false;
      document.fonts.removeEventListener('loadingdone', settle);
    };
  }, []);

  return (
    <div class={away ? 'lv-flowwrap is-away' : 'lv-flowwrap'}>
      <div
        class="lv-flow"
        ref={box}
        lang={S.language.value ?? undefined}
        dir={bundle.value?.dir ?? 'ltr'}
        tabIndex={0}
        role="region"
        aria-label={t('read.area')}
        onScroll={(e) => {
          if (settling.current) return;
          const el = e.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          follow.current = atEnd;
          setAway(!atEnd);
        }}
      >
        {note !== null ? <p class="lv-flow__note">{note}</p> : null}
        {flow.paragraphs.map((p) => (
          <p key={p.entry} class={progress === null && p === last ? 'lv-flow__p is-current' : 'lv-flow__p'}>
            {p.text}
          </p>
        ))}
        {progress !== null ? (
          <p class="lv-flow__p is-current">
            {progress.text.slice(0, progress.freshFrom)}
            <span class="lv-flow__fresh">{progress.text.slice(progress.freshFrom)}</span>
          </p>
        ) : null}
      </div>
      {away ? (
        <Button variant="primary" class="lv-flow__jump" onClick={jumpToNew}>
          {t('read.toNewText')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Song (SPEC screen 4): the translated section, what comes next, and whether
 * the voice reads it. On the reading screen (`reading`) the section is set like
 * the spoken text, at the same size, and the voice choice is behind "Opțiuni".
 */
/**
 * "Muzica din sală la cântări": shown only while the church sends the mixer's
 * sound for a song. On, the balance between the music and the voice follows.
 */
function SongOriginal(props: ListenProps): JSX.Element {
  return (
    <div class="lv-original">
      <Switch checked={S.songOriginal.value} onChange={props.onToggleSongOriginal} label={t('song.original')} hint={t('song.originalHint')} />
      {S.songOriginal.value ? <Balance value={S.songBalance.value} onChange={props.onSongBalance} label={t('song.balance')} start={t('song.balanceMusic')} end={t('song.balanceVoice')} /> : null}
    </div>
  );
}

function Song(props: ListenProps & { reading?: boolean }): JSX.Element {
  const { onToggleSongVoice, reading } = props;
  const s = S.song.value;
  if (!s) return <></>;
  // "The voice reads the verses — once, at the start of the verse": a label and its explanation.
  const [voiceLabel, voiceHint] = t('song.voiceReadsVerses').split(' — ');
  return (
    <section class={reading === true ? 'lv-song lv-song--reading' : 'lv-song'}>
      <p class="lv-song__label">
        <Icon name="note" size={18} /> {t('song.label')}
      </p>
      <h2 class="lv-song__title">{s.title}</h2>
      <p class="lv-song__section">{s.section}</p>
      {/* Not translated now (the daily limit of the translation is reached): the lyrics as sung, and saying so. */}
      {s.translated ? null : (
        <p class="lv-song__assung" role="note">
          <Icon name="info" size={16} /> {t('song.asSung')}
        </p>
      )}
      <p class="lv-song__text" lang={s.translated ? (S.language.value ?? undefined) : undefined} dir={s.translated ? (bundle.value?.dir ?? 'ltr') : 'auto'}>
        {s.text}
      </p>
      {/* A section read once already (the chorus again): the person may hear it once more. */}
      {S.songAudioUrl.value !== null && S.songVoice.value && !S.songReading.value ? (
        <Button variant="ghost" icon="volume" class="lv-song__again" onClick={props.onReadSongAgain}>
          {t('song.readAgain')}
        </Button>
      ) : null}
      {s.nextLabel !== null ? (
        <div class="lv-song__next">
          <p>{t('song.next', { section: s.nextLabel })}</p>
          {s.nextLine !== null ? <p class="lv-song__nextline">{s.nextLine}</p> : null}
        </div>
      ) : null}
      {reading === true ? null : (
        <div class="lv-song__voice">
          <Switch checked={S.songVoice.value} onChange={onToggleSongVoice} label={voiceLabel ?? ''} {...(voiceHint !== undefined ? { hint: voiceHint.charAt(0).toLocaleUpperCase() + voiceHint.slice(1) } : {})} />
          {S.service.value?.songOriginal === true ? <SongOriginal {...props} /> : null}
        </div>
      )}
    </section>
  );
}

/** How big a quick signal can be set: a word or two fills the screen, a sentence steps down. */
function signalSize(text: string): '' | 'medium' | 'long' | 'longest' {
  const length = text.trim().length;
  if (length <= 24) return '';
  if (length <= 60) return 'medium';
  if (length <= 140) return 'long';
  return 'longest';
}

function QuickSignal({ text }: { text: string }): JSX.Element {
  const size = signalSize(text);
  return (
    <div class="lv-signal" role="alert">
      <p class={size === '' ? 'lv-signal__text' : `lv-signal__text lv-signal__text--${size}`}>{text}</p>
    </div>
  );
}
