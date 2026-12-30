/**
 * The listener orchestrator. It owns the flow — bootstrap, choose a language,
 * join the realtime channel and the audio room, and react to messages — and it
 * is the only writer of the state signals the screens read.
 */
import './listener.css';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { effect } from '@preact/signals';
import { fetchChurch, fetchBundle, requestListen, HttpError, type Bundle, type EventLanguage, type ListenGrant } from './api.ts';
import { Button, VoiceBars } from '../ui/index.ts';
import { startupLine } from './startup-lines.ts';
import { loadPrefs, savePrefs, phoneLanguage, lastChurch, rememberChurch, type DevicePrefs } from './device.ts';
import { RealtimeClient, type ServerMessage } from './realtime.ts';
import { ListenerAudio, playTestTone } from './audio.ts';
import { keepScreenOn } from './wake.ts';
import { bundle as bundleSignal, t } from './i18n.ts';
import { BundleLoader } from './bundle-loader.ts';
import { changeNotice, isNativeApp, keepSoundAlive, letSoundRest, watchHeadphones } from '../native.ts';
import { headphoneReport } from '../../../src/lib/headphones.ts';
import { clampReadingStep } from '../../../src/lib/reading-size.ts';
import { clampBalance } from '../../../src/lib/song-mix.ts';
import { SongReadings } from '../../../src/lib/song-reading.ts';
import * as S from './state.ts';
import { roomCommandWait } from './room-command.ts';
import { ChooseLanguage, Waiting, Listen } from './Screens.tsx';
import { Help } from './Help.tsx';
import { helpSteps, type HelpIssue, type HelpStep, type HelpView } from '../../../src/lib/help.ts';

/** How often the choose-language screen checks for a language added since it opened. */
const CHOOSE_REFRESH_MS = 30_000;
/** How old the church's coming programs may get on a page that stays open. */
const PROGRAMS_REFRESH_MS = 10 * 60_000;

function slugFromPath(): string {
  const seg = location.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  // `/listen` is the listener app without a church (`/` itself is the front page).
  return seg === 'listen' ? '' : decodeURIComponent(seg);
}

/** "app 1.2.0" inside the installed app, "web 1.2.0" in a browser. */
function appLabel(): string {
  return `${isNativeApp() ? 'app' : 'web'} ${__APP_VERSION__}`;
}

function applyBundle(b: Bundle): void {
  bundleSignal.value = b;
  document.documentElement.lang = b.lang;
  document.documentElement.dir = b.dir;
}

/** Waits before asking for a fresh audio grant after LiveKit gave up: 1 s, 2 s, 4 s … at most 30 s. */
function audioRetryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 30_000);
}

/** How long the AI may take to sort a description before the person is offered the team instead. */
const TRIAGE_WAIT_MS = 8000;
/** A chat message the server has not confirmed by then is shown as not sent. */
const CHAT_ACK_WAIT_MS = 10_000;

function chatId(): string {
  return Math.random().toString(36).slice(2, 12).padEnd(6, '0');
}

/** A sung section read aloud can take a while; past this the translation comes back up regardless. */
const SONG_VOICE_MAX_MS = 60_000;

export function ListenerApp(): JSX.Element {
  const realtime = useRef<RealtimeClient | null>(null);
  const audio = useRef<ListenerAudio | null>(null);
  /** The song sections the voice already read in this song: each once, unless the person asks again. */
  const readings = useRef(new SongReadings());
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the church's language list was last fetched, so the choose screen does not ask twice in a row. */
  const languagesFetchedAt = useRef(0);
  /** Rejoining the audio room after LiveKit gave up on it (audit C7). */
  const audioRetry = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({ timer: null, attempt: 0 });
  const slug = useRef<string>(slugFromPath());
  /** The interface strings for the language being followed: swapped whole when they arrive, retried when they do not. */
  const strings = useRef<BundleLoader | null>(null);
  strings.current ??= new BundleLoader({ fetch: (lang) => fetchBundle(lang, slug.current), apply: applyBundle });
  /** Waiting for the AI to sort a description. */
  const triageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Whether audio data was arriving at the last look (null = unknown). */
  const audioOk = useRef<boolean | null>(null);

  // Safari on iPhone shows a pressed state (:active) only on a page that listens for touches.
  useEffect(() => {
    const nothing = (): void => undefined;
    document.addEventListener('touchstart', nothing, { passive: true });
    return () => {
      document.removeEventListener('touchstart', nothing);
    };
  }, []);

  useEffect(() => {
    void bootstrap();
    // Tell the team's panel what this phone is doing: on every change, when the
    // app is left or returned to, and every few seconds (which also refreshes
    // whether audio data is arriving).
    // (reportState reads the state signals, so this effect re-runs when any of them changes.)
    const stopWatching = effect(() => {
      reportState();
    });
    const onVisibility = (): void => {
      reportState();
    };
    document.addEventListener('visibilitychange', onVisibility);
    // The installed app only: follow the headphones, and keep the sound off
    // while there are none. In a browser neither of these ever does anything
    // (there the "Am căștile puse" step in startAudio stands in for them).
    let stopFollowing: () => void = () => undefined;
    let gone = false;
    void watchHeadphones((connected) => {
      S.headphones.value = connected;
    }).then((stop) => {
      if (gone) stop();
      else stopFollowing = stop;
    });
    const stopHolding = effect(() => {
      holdForHeadphones(S.heldForHeadphones.value);
    });
    // The screen stays on for as long as a language is being followed, with or
    // without sound: people read the text too.
    const stopScreen = effect(() => {
      if (S.phase.value !== 'live') return;
      return keepScreenOn();
    });
    // On the choose-language screen the list stays current: a language the team
    // adds mid-service shows up here too (phones already listening hear of it on
    // the realtime channel instead).
    const stopChooseRefresh = effect(() => {
      if (S.phase.value !== 'choose') return;
      // Straight after the first load the list is fresh already; coming back from "change language" it may not be.
      if (Date.now() - languagesFetchedAt.current > CHOOSE_REFRESH_MS / 3) void refreshLanguages();
      const every = setInterval(() => void refreshLanguages(), CHOOSE_REFRESH_MS);
      const onShow = (): void => {
        if (document.visibilityState === 'visible') void refreshLanguages();
      };
      document.addEventListener('visibilitychange', onShow);
      return () => {
        clearInterval(every);
        document.removeEventListener('visibilitychange', onShow);
      };
    });
    // NEXT-PROGRAM: a page left open (or an installed app returned to days later) learns of a changed program.
    const onReturn = (): void => {
      if (document.visibilityState === 'visible' && S.phase.peek() === 'live' && Date.now() - languagesFetchedAt.current > PROGRAMS_REFRESH_MS) void refreshLanguages();
    };
    document.addEventListener('visibilitychange', onReturn);
    const programsTimer = setInterval(onReturn, PROGRAMS_REFRESH_MS);
    const timer = setInterval(() => {
      void audio.current?.playout().then((p) => {
        audioOk.current = p.audioOk;
        reportState();
      });
    }, 5000);
    return () => {
      gone = true;
      stopFollowing();
      stopHolding();
      stopScreen();
      stopChooseRefresh();
      stopWatching();
      strings.current?.stop();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('visibilitychange', onReturn);
      clearInterval(programsTimer);
      clearInterval(timer);
      teardown();
    };
  }, []);

  function reportState(): void {
    realtime.current?.reportState({
      visible: document.visibilityState === 'visible',
      playing: S.playing.value,
      text: S.showText.value,
      weak: S.weakConnection.value,
      lowBandwidth: S.lowBandwidth.value,
      audioOk: audioOk.current,
      connected: S.connected.value,
      ua: navigator.userAgent,
      app: appLabel(),
      ...headphoneReport(S.headphoneRule(), S.wantSound.value),
    });
  }

  /**
   * The headphones rule of the installed app. Without headphones every sound
   * stops at once (the translation and any voice cue); when they are back, the
   * sound returns by itself if the person had asked for it.
   */
  function holdForHeadphones(held: boolean): void {
    const a = audio.current;
    if (held) {
      if (a?.wantsPlaying === true) S.wantSound.value = true;
      a?.pause();
      a?.stopCue();
      // The service stays, so the sound can come back with the screen locked.
      if (S.wantSound.peek()) void changeNotice(S.church.peek()?.church.name ?? '', t('headphones.connect'));
    } else if (S.wantSound.peek() && a && !a.wantsPlaying) {
      void startAudio(a);
    }
  }

  /** The server says "this audio left me at atMs": answer with how long it takes to be heard here. */
  async function answerMark(seq: number, atMs: number): Promise<void> {
    const rt = realtime.current;
    const serverNow = rt?.serverNow() ?? null;
    if (!rt || serverNow === null || !S.playing.value) return;
    const transitMs = serverNow - atMs;
    const { bufferMs, audioOk: ok } = (await audio.current?.playout()) ?? { bufferMs: null, audioOk: null };
    audioOk.current = ok;
    rt.send({ t: 'played', seq, transitMs, bufferMs });
  }

  async function bootstrap(): Promise<void> {
    const s = slug.current;
    if (s === '') {
      S.errorKind.value = 'noAddress';
      S.phase.value = 'error';
      return;
    }
    try {
      const info = await fetchChurch(s);
      languagesFetchedAt.current = Date.now();
      S.church.value = info;
      S.dayLimit.value = info.liveLimitReached === true;
      rememberChurch(s);
      const prefs = loadPrefs(s);
      S.deviceCode.value = prefs.code;
      S.showText.value = prefs.text;
      S.songVoice.value = prefs.songVoice;
      S.songOriginal.value = prefs.songOriginal;
      S.songBalance.value = prefs.songBalance;
      S.textSize.value = prefs.textSize;

      const offered = new Set(info.languages.map((l) => l.code));
      const uiLang = prefs.language ?? (info.interfaceLocales.includes(phoneLanguage()) ? phoneLanguage() : 'en');
      // Without these strings the screen is in English (compiled in) until they come.
      await strings.current?.load(uiLang);
      // DEMO-CHURCH: the demo has ended: the page says so, in the listener's language, and stops here.
      if (info.demoEnded === true) {
        S.errorKind.value = 'demoEnded';
        S.phase.value = 'error';
        return;
      }

      if (prefs.language !== null && offered.has(prefs.language)) {
        await choose(prefs.language, prefs);
      } else {
        S.phase.value = 'choose';
      }
    } catch (err) {
      fail(err);
    }
  }

  /** Fetches the church's event languages again; a failure leaves the list as it was. */
  async function refreshLanguages(): Promise<void> {
    try {
      const info = await fetchChurch(slug.current);
      languagesFetchedAt.current = Date.now();
      setLanguages(info.languages);
      const current = S.church.peek();
      if (current !== null) S.church.value = { ...current, programs: info.programs ?? [] };
    } catch {
      /* keep what is on screen */
    }
  }

  function setLanguages(languages: readonly EventLanguage[]): void {
    const current = S.church.peek();
    if (current !== null) S.church.value = { ...current, languages };
  }

  /** Shows why it did not work, in plain words, and tries again by itself when that can help. */
  function fail(err: unknown): void {
    const status = err instanceof HttpError ? err.status : null;
    const kind: S.ErrorKind = status === null ? 'noConnection' : status === 404 ? 'noChurch' : status === 403 ? 'blocked' : status === 429 ? 'full' : status === 503 ? 'noAudio' : 'other';
    S.errorKind.value = kind;
    S.phase.value = 'error';
    if (kind === 'noChurch' && lastChurch() === slug.current) rememberChurch(null);
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    if (kind === 'noConnection' || kind === 'other') {
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null;
        if (S.phase.value === 'error') void bootstrap();
      }, 5000);
    }
  }

  async function choose(code: string, prefs?: DevicePrefs): Promise<void> {
    const s = slug.current;
    S.language.value = code;
    // The whole app follows the chosen language. The strings load alongside the
    // audio grant; a failure keeps the current ones on screen and retries alone.
    const loading = strings.current?.load(code);
    const current = prefs ?? loadPrefs(s);
    const next: DevicePrefs = { ...current, language: code, code: S.deviceCode.value };
    savePrefs(s, next);
    try {
      const [grant] = await Promise.all([requestListen(s, code, S.deviceCode.value), loading]);
      S.deviceCode.value = grant.deviceCode;
      savePrefs(s, { ...next, code: grant.deviceCode });
      S.phase.value = 'live';
      S.awaitingTap.value = true;
      connect(grant);
    } catch (err) {
      fail(err);
    }
  }

  function connect(grant: ListenGrant): void {
    realtime.current?.close();
    audio.current?.close();
    stopAudioRetry();

    const rt = new RealtimeClient(grant.realtimePath, {
      onMessage: handleMessage,
      onConnectedChange: (c) => {
        S.connected.value = c;
      },
      onWeakConnection: () => {
        S.weakConnection.value = true;
        S.lowBandwidth.value = true;
      },
    });
    rt.start();
    realtime.current = rt;

    // A new connection waits for the person's tap again.
    S.wantSound.value = false;
    const a = new ListenerAudio({
      onPlayingChange: (p) => {
        S.playing.value = p;
        if (p) S.awaitingTap.value = false;
      },
      onError: () => {
        S.awaitingTap.value = true;
      },
      onLink: (link) => {
        if (audio.current !== a) return;
        S.audioLink.value = link;
        if (link === 'connected') {
          // Back with a fresh grant: a tap that was waiting only because of the break is not needed.
          if (audioRetry.current.attempt > 0 && a.wantsPlaying) S.awaitingTap.value = false;
          audioRetry.current.attempt = 0;
        }
        // LiveKit retries a short break itself; "disconnected" means it gave up, so rejoin with a fresh grant.
        if (link === 'disconnected') scheduleAudioRetry(a);
      },
    });
    void a.connect(grant.livekit.url, grant.livekit.token, grant.livekit.track);
    audio.current = a;
    a.setBalance(S.songBalance.peek());
    syncOriginal();
  }

  /** The original sound at songs plays while the server sends it (a song is on) and the person has it on. */
  function syncOriginal(): void {
    audio.current?.setOriginal(S.service.peek()?.songOriginal === true && S.songOriginal.peek());
  }

  /** Reads a song section's voice; the music under it goes down meanwhile. */
  function readSection(url: string): void {
    const a = audio.current;
    if (!a) return;
    a.stopCue();
    S.songReading.value = true;
    void a.playCue(url, SONG_VOICE_MAX_MS, 'song').finally(() => {
      if (S.songAudioUrl.peek() === url) S.songReading.value = false;
    });
  }

  function scheduleAudioRetry(a: ListenerAudio): void {
    const retry = audioRetry.current;
    if (retry.timer !== null) return;
    retry.timer = setTimeout(() => {
      retry.timer = null;
      void rejoinAudio(a);
    }, audioRetryDelay(retry.attempt));
    retry.attempt += 1;
  }

  async function rejoinAudio(a: ListenerAudio): Promise<void> {
    const code = S.language.value;
    if (audio.current !== a || code === null) return;
    try {
      const grant = await requestListen(slug.current, code, S.deviceCode.value);
      if (audio.current !== a) return; // the language changed or the page reconnected meanwhile
      await a.connect(grant.livekit.url, grant.livekit.token, grant.livekit.track);
    } catch {
      // No grant (offline, server restarting): try again, a little later each time.
      if (audio.current === a) scheduleAudioRetry(a);
    }
  }

  function stopAudioRetry(): void {
    if (audioRetry.current.timer !== null) clearTimeout(audioRetry.current.timer);
    audioRetry.current = { timer: null, attempt: 0 };
    S.audioLink.value = 'connected';
  }

  function handleMessage(message: ServerMessage): void {
    switch (message.t) {
      case 'hello':
        if (message.deviceCode) S.deviceCode.value = message.deviceCode;
        reportState();
        break;
      case 'mark':
        void answerMark(message.seq, message.atMs);
        break;
      case 'state':
        S.service.value = message.service;
        if (message.service.running) S.dayLimit.value = false;
        syncOriginal();
        break;
      case 'text':
        if (message.language === S.language.value) S.transcript.value = S.addToFlow(S.transcript.value, message);
        break;
      case 'source-text':
        S.sourceFlow.value = S.addToFlow(S.sourceFlow.value, message);
        break;
      case 'song': {
        const newSection = S.song.peek()?.hash !== message.hash;
        S.song.value = { hash: message.hash, title: message.title, section: message.section, text: message.text, nextLabel: message.nextLabel, nextLine: message.nextLine, translated: message.translated !== false };
        S.songAudioUrl.value = message.audioUrl;
        // The voice reads a section once in a song, as it appears: not the chorus again (the lyrics
        // card offers to read it again), not at all if the person turned the voice off.
        const read = readings.current.shouldRead(message.title, message.hash, S.songVoice.value && message.audioUrl !== null);
        if (read && message.audioUrl !== null) readSection(message.audioUrl);
        else if (newSection) {
          audio.current?.stopCue();
          S.songReading.value = false;
        }
        break;
      }
      case 'demo-stop':
        // DEMO-CHURCH: stopped by the demo's daily limit (or its end): the waiting screen says so.
        if (message.reason === 'limit') S.dayLimit.value = true;
        else {
          S.errorKind.value = 'demoEnded';
          S.phase.value = 'error';
        }
        break;
      case 'song-clear':
        S.song.value = null;
        S.songAudioUrl.value = null;
        S.songReading.value = false;
        readings.current.clear();
        audio.current?.stopCue();
        break;
      case 'languages':
        // The team added a language mid-service: the picker offers it; what plays now is untouched.
        setLanguages(message.languages);
        break;
      case 'signal':
        S.banner.value = { id: message.id, text: message.text };
        if (bannerTimer.current !== null) clearTimeout(bannerTimer.current);
        bannerTimer.current = setTimeout(() => {
          S.banner.value = null;
        }, Math.max(1500, message.leavesInMs));
        // A short buzz where the platform allows it (not on iOS), and the voice cue.
        if (typeof navigator.vibrate === 'function') navigator.vibrate(200);
        if (message.audioUrl !== null) void audio.current?.playCue(message.audioUrl);
        break;
      case 'signal-audio':
        // The voice of a typed message, a moment after its banner: said only while that banner is still up.
        if (S.banner.value?.id === message.id) void audio.current?.playCue(message.audioUrl);
        break;
      case 'signal-cancel':
        if (S.banner.value?.id === message.id) {
          S.banner.value = null;
          audio.current?.stopCue();
        }
        break;
      case 'message': {
        if (typeof navigator.vibrate === 'function') navigator.vibrate(200);
        // A typed message is part of the conversation with the team; while it is open it shows there.
        if (message.text !== null) S.chat.value = [...S.chat.value, { id: chatId(), from: 'team', text: message.text, status: 'sent' }];
        if (message.text !== null && S.help.value?.stage === 'chat') break;
        // Stays until the person taps its button: nothing here disappears unread.
        S.operatorMessage.value = { text: message.text, preset: message.preset };
        break;
      }
      case 'chat-ack':
        S.chat.value = S.chat.value.map((l) => (l.id === message.id ? { ...l, status: message.ok ? 'sent' : 'failed' } : l));
        break;
      case 'triage':
        triageDone(message.issue);
        break;
      case 'command': {
        // A command for the whole room names a short wait, different on every
        // phone, so they do not all reach the server at the same instant.
        const data = message.data ?? {};
        const wait = roomCommandWait(data);
        if (wait > 0) {
          setTimeout(() => {
            handleCommand(message.command, data);
          }, wait);
        } else handleCommand(message.command, data);
        break;
      }
    }
  }

  function handleCommand(command: string, data: Record<string, unknown>): void {
    switch (command) {
      case 'reload':
        location.reload();
        break;
      case 'low-bandwidth':
        S.lowBandwidth.value = data['on'] !== false;
        break;
      case 'switch-text':
        toggleText(true);
        break;
      case 'reconnect': {
        // A fresh grant: both the realtime channel and the audio room are rejoined.
        const code = S.language.value;
        if (code !== null) void choose(code);
        break;
      }
      case 'change-language': {
        const code = data['language'];
        const offered = S.church.value?.languages.some((l) => l.code === code) ?? false;
        if (typeof code === 'string' && offered && code !== S.language.value) void choose(code);
        break;
      }
      case 'test-tone':
        // A tone from the speaker is still sound in the room: without headphones (or, in a browser, before
        // the person confirmed them) it is not played.
        void (S.heldForHeadphones.value || S.headphonesUnconfirmed() ? Promise.resolve(false) : playTestTone()).then((played) => {
          realtime.current?.send({ t: 'tone', played });
        });
        break;
    }
  }

  function dismissMessage(): void {
    const message = S.operatorMessage.value;
    S.operatorMessage.value = null;
    // "Start the sound" is the one thing the team cannot do remotely: its button does it.
    if (message?.preset === 'start-audio') {
      const a = audio.current;
      if (a) void startAudio(a);
    }
  }

  async function togglePlay(): Promise<void> {
    const a = audio.current;
    if (!a) return;
    if (a.wantsPlaying) {
      S.wantSound.value = false;
      a.pause();
      void letSoundRest();
    } else {
      await startAudio(a);
    }
  }

  async function startAudio(a: ListenerAudio): Promise<void> {
    if (S.headphonesUnconfirmed()) {
      // A browser cannot see the headphones: nothing plays until the person says they are on.
      S.askingHeadphones.value = true;
      return;
    }
    S.wantSound.value = true;
    const church = S.church.value?.church.name ?? '';
    if (S.heldForHeadphones.value) {
      // No headphones: nothing plays. The wish is kept, the service is started
      // on this tap, and the sound begins by itself once they are connected.
      void keepSoundAlive(church, t('headphones.connect'));
      return;
    }
    // In the Android app: asked on this tap, so the sound goes on with the screen locked.
    void keepSoundAlive(church, t('listen.heading.on'));
    await a.play();
  }

  /**
   * "Am căștile puse": held in memory only, so any reload of the page (the person's,
   * or one the team sends) asks again. Reconnecting without a reload does not.
   * Then the sound starts on this same tap.
   */
  function confirmHeadphones(): void {
    S.headphonesConfirmed.value = true;
    S.askingHeadphones.value = false;
    const a = audio.current;
    if (a) void startAudio(a);
  }

  function cancelHeadphones(): void {
    S.askingHeadphones.value = false;
  }

  function changeLanguage(): void {
    realtime.current?.close();
    audio.current?.close();
    stopAudioRetry();
    void letSoundRest();
    realtime.current = null;
    audio.current = null;
    S.wantSound.value = false;
    S.playing.value = false;
    S.awaitingTap.value = false;
    S.song.value = null;
    S.songAudioUrl.value = null;
    S.songReading.value = false;
    readings.current.clear();
    S.transcript.value = S.EMPTY_FLOW;
    S.sourceFlow.value = S.EMPTY_FLOW;
    S.phase.value = 'choose';
  }

  function toggleText(on: boolean): void {
    S.showText.value = on;
    savePrefs(slug.current, { ...loadPrefs(slug.current), text: on });
  }
  function toggleSongVoice(on: boolean): void {
    S.songVoice.value = on;
    savePrefs(slug.current, { ...loadPrefs(slug.current), songVoice: on });
    if (!on) {
      audio.current?.stopCue();
      S.songReading.value = false;
    }
  }
  function toggleSongOriginal(on: boolean): void {
    S.songOriginal.value = on;
    savePrefs(slug.current, { ...loadPrefs(slug.current), songOriginal: on });
    syncOriginal();
  }
  function changeSongBalance(value: number): void {
    const balance = clampBalance(value);
    S.songBalance.value = balance;
    savePrefs(slug.current, { ...loadPrefs(slug.current), songBalance: balance });
    audio.current?.setBalance(balance);
  }
  /** "Citește din nou" on the lyrics card: the section's voice once more. */
  function readSongAgain(): void {
    const url = S.songAudioUrl.peek();
    if (url !== null) readSection(url);
  }
  function changeTextSize(step: number): void {
    const size = clampReadingStep(S.textSize.value + step);
    S.textSize.value = size;
    savePrefs(slug.current, { ...loadPrefs(slug.current), textSize: size });
  }

  // ── Guided help ("Am o problemă") ─────────────────────────────────────
  function helpView(): HelpView {
    const langState = S.currentLanguageState();
    return {
      connected: S.connected.value,
      running: S.service.value?.running ?? false,
      songPaused: S.service.value?.songPause?.paused === true && S.song.value !== null,
      muted: langState?.muted ?? false,
      capped: langState?.capped ?? false,
      paused: S.pausedNote() === 'listen.paused',
      waitingSpeaker: S.pausedNote() === 'listen.waitingSpeaker',
      languageActive: langState?.active ?? null,
      heldForHeadphones: S.heldForHeadphones.value,
      playing: S.playing.value && !S.awaitingTap.value,
      weak: S.weakConnection.value || S.audioLink.value !== 'connected',
      showText: S.showText.value,
      languages: S.church.value?.languages.length ?? 0,
    };
  }

  function setHelp(patch: Partial<S.HelpState>): void {
    const h = S.help.peek();
    if (h !== null) S.help.value = { ...h, ...patch };
  }

  /** Tells the team what the guide found; nothing is sent until the person chose an issue. */
  function reportHelp(solved: boolean | null, escalated = false): void {
    const h = S.help.peek();
    if (h?.issue == null) return;
    realtime.current?.send({ t: 'help', issue: h.issue, tried: [...h.tried], solved, escalated });
  }

  function openHelp(): void {
    // Once the person has written to the team, the conversation is where they come back to.
    S.help.value = { stage: S.chat.value.length > 0 ? 'chat' : 'choose', issue: null, steps: [], index: 0, tried: [], draft: '' };
  }

  function chooseIssue(issue: HelpIssue, draft = ''): void {
    const steps = helpSteps(issue, helpView());
    // Nothing the app can do for "something else": straight to the team.
    S.help.value = { stage: issue === 'other' ? 'chat' : 'steps', issue, steps, index: 0, tried: [], draft };
    reportHelp(null);
  }

  function describeProblem(text: string): void {
    if (!S.connected.value) {
      chooseIssue('other', text);
      return;
    }
    setHelp({ stage: 'finding', draft: text });
    realtime.current?.send({ t: 'triage', text });
    if (triageTimer.current !== null) clearTimeout(triageTimer.current);
    triageTimer.current = setTimeout(() => {
      triageDone(null);
    }, TRIAGE_WAIT_MS);
  }

  /** The AI's answer (or none): the steps for that issue, or the team with the description ready to send. */
  function triageDone(issue: HelpIssue | null): void {
    if (triageTimer.current !== null) clearTimeout(triageTimer.current);
    triageTimer.current = null;
    const h = S.help.peek();
    if (h?.stage !== 'finding') return;
    chooseIssue(issue ?? 'other', h.draft);
  }

  function helpAction(step: HelpStep): void {
    const h = S.help.peek();
    if (h === null) return;
    if (!h.tried.includes(step)) setHelp({ tried: [...h.tried, step] });
    reportHelp(null);
    const a = audio.current;
    switch (step) {
      case 'startSound':
        if (a) void startAudio(a);
        break;
      case 'testTone':
        void playTestTone();
        break;
      case 'reconnect': {
        const code = S.language.value;
        if (code !== null) void choose(code);
        break;
      }
      case 'reload':
        location.reload();
        break;
      case 'changeLanguage':
        S.help.value = null;
        changeLanguage();
        break;
      case 'showText':
        toggleText(true);
        break;
      default:
        break;
    }
  }

  function helpWorked(): void {
    reportHelp(true);
    setHelp({ stage: 'solved' });
  }

  function helpBack(): void {
    const h = S.help.peek();
    if (h === null) return;
    if (h.stage === 'chat' && h.issue !== null && h.issue !== 'other') setHelp({ stage: 'steps', index: Math.min(h.index, h.steps.length) });
    else S.help.value = { ...h, stage: 'choose', issue: null, steps: [], index: 0, tried: [] };
  }

  function sendChat(text: string): void {
    const first = !S.chat.value.some((l) => l.from === 'me');
    const id = chatId();
    S.chat.value = [...S.chat.value, { id, from: 'me', text, status: 'sending' }];
    setHelp({ draft: '' });
    realtime.current?.send({ t: 'chat', id, text });
    setTimeout(() => {
      if (S.chat.value.some((l) => l.id === id && l.status === 'sending')) S.chat.value = S.chat.value.map((l) => (l.id === id ? { ...l, status: 'failed' } : l));
    }, CHAT_ACK_WAIT_MS);
    if (first) {
      // Asking the team is the old "problem" flag too: the team's list shows this phone, with its state.
      if (S.help.peek()?.issue == null) setHelp({ issue: 'other' });
      reportHelp(false, true);
      reportProblem();
    }
  }

  function reportProblem(): void {
    const langState = S.currentLanguageState();
    realtime.current?.reportProblem({
      visible: document.visibilityState === 'visible',
      playing: S.playing.value,
      text: S.showText.value,
      weak: S.weakConnection.value,
      lowBandwidth: S.lowBandwidth.value,
      audioOk: audioOk.current,
      ua: navigator.userAgent,
      app: appLabel(),
      ...headphoneReport(S.headphoneRule(), S.wantSound.value),
      connected: S.connected.value,
      language: S.language.value,
      languageActive: langState?.active ?? null,
    });
    S.problemSent.value = true;
  }

  function teardown(): void {
    realtime.current?.close();
    audio.current?.close();
    void letSoundRest();
    stopAudioRetry();
    if (bannerTimer.current !== null) clearTimeout(bannerTimer.current);
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    if (triageTimer.current !== null) clearTimeout(triageTimer.current);
  }

  const helpSheet = (
    <Help
      onIssue={(issue) => {
        chooseIssue(issue);
      }}
      onDescribe={describeProblem}
      onAction={helpAction}
      onWorked={helpWorked}
      onNext={() => {
        const h = S.help.peek();
        if (h !== null) setHelp({ index: h.index + 1 });
      }}
      onToTeam={() => {
        setHelp({ stage: 'chat' });
      }}
      onSend={sendChat}
      onBack={helpBack}
      onClose={() => {
        S.help.value = null;
      }}
    />
  );

  // ── Render ────────────────────────────────────────────────────────────
  const p = S.phase.value;
  if (p === 'loading') {
    return (
      <main class="lv lv--loading" aria-busy="true">
        <VoiceBars active size="lg" />
        <p role="status">{startupLine('loading')}</p>
      </main>
    );
  }
  if (p === 'error') {
    return (
      <main class="lv lv--error">
        <p role="alert">{startupLine(S.errorKind.value)}</p>
        {S.errorKind.value === 'noChurch' || S.errorKind.value === 'noAddress' || S.errorKind.value === 'demoEnded' ? null : (
          <Button
            variant="secondary"
            onClick={() => {
              S.phase.value = 'loading';
              void bootstrap();
            }}
          >
            {startupLine('retry')}
          </Button>
        )}
      </main>
    );
  }
  if (p === 'choose') {
    const info = S.church.value;
    return (
      <ChooseLanguage
        languages={info?.languages ?? []}
        remembered={S.language.value}
        preselect={phoneLanguage()}
        onChoose={(code) => void choose(code)}
      />
    );
  }
  // live
  if (!(S.service.value?.running ?? false)) {
    return <Waiting onChangeLanguage={changeLanguage} onDismissMessage={dismissMessage} />;
  }
  return (
    <>
      <Listen
        onTogglePlay={() => void togglePlay()}
        onTapToHear={() => {
          const a = audio.current;
          if (a) void startAudio(a);
        }}
        onChangeLanguage={changeLanguage}
        onToggleText={toggleText}
        onToggleSongVoice={toggleSongVoice}
        onToggleSongOriginal={toggleSongOriginal}
        onSongBalance={changeSongBalance}
        onReadSongAgain={readSongAgain}
        onTextSize={changeTextSize}
        onProblem={openHelp}
        onDismissMessage={dismissMessage}
        onConfirmHeadphones={confirmHeadphones}
        onCancelHeadphones={cancelHeadphones}
      />
      {helpSheet}
    </>
  );
}
