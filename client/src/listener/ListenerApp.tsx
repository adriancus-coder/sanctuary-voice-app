/**
 * The listener orchestrator. It owns the flow — bootstrap, choose a language,
 * join the realtime channel and the audio room, and react to messages — and it
 * is the only writer of the state signals the screens read.
 */
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { fetchChurch, fetchBundle, requestListen, type Bundle, type ListenGrant } from './api.ts';
import { loadPrefs, savePrefs, phoneLanguage, type DevicePrefs } from './device.ts';
import { RealtimeClient, type ServerMessage } from './realtime.ts';
import { ListenerAudio, requestWakeLock } from './audio.ts';
import { bundle as bundleSignal } from './i18n.ts';
import * as S from './state.ts';
import { ChooseLanguage, Waiting, Listen } from './Screens.tsx';

function slugFromPath(): string {
  const seg = location.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  return decodeURIComponent(seg);
}

function applyBundle(b: Bundle): void {
  bundleSignal.value = b;
  document.documentElement.lang = b.lang;
  document.documentElement.dir = b.dir;
}

export function ListenerApp(): JSX.Element {
  const realtime = useRef<RealtimeClient | null>(null);
  const audio = useRef<ListenerAudio | null>(null);
  const releaseWakeLock = useRef<(() => void) | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slug = useRef<string>(slugFromPath());

  useEffect(() => {
    void bootstrap();
    return () => {
      teardown();
    };
  }, []);

  async function bootstrap(): Promise<void> {
    const s = slug.current;
    if (s === '') {
      S.phase.value = 'error';
      S.errorMessage.value = 'No church address.';
      return;
    }
    try {
      const info = await fetchChurch(s);
      S.church.value = info;
      const prefs = loadPrefs(s);
      S.deviceCode.value = prefs.code;
      S.showText.value = prefs.text;
      S.songVoice.value = prefs.songVoice;

      const offered = new Set(info.languages.map((l) => l.code));
      const uiLang = prefs.language ?? (info.interfaceLocales.includes(phoneLanguage()) ? phoneLanguage() : 'en');
      applyBundle(await fetchBundle(uiLang, s));

      if (prefs.language !== null && offered.has(prefs.language)) {
        await choose(prefs.language, prefs);
      } else {
        S.phase.value = 'choose';
      }
    } catch (err) {
      S.phase.value = 'error';
      S.errorMessage.value = String(err);
    }
  }

  async function choose(code: string, prefs?: DevicePrefs): Promise<void> {
    const s = slug.current;
    S.language.value = code;
    applyBundle(await fetchBundle(code, s));
    const current = prefs ?? loadPrefs(s);
    const next: DevicePrefs = { ...current, language: code, code: S.deviceCode.value };
    savePrefs(s, next);
    try {
      const grant = await requestListen(s, code, S.deviceCode.value);
      S.deviceCode.value = grant.deviceCode;
      savePrefs(s, { ...next, code: grant.deviceCode });
      S.phase.value = 'live';
      S.awaitingTap.value = true;
      connect(grant);
    } catch (err) {
      S.phase.value = 'error';
      S.errorMessage.value = String(err);
    }
  }

  function connect(grant: ListenGrant): void {
    realtime.current?.close();
    audio.current?.close();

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

    const a = new ListenerAudio({
      onPlayingChange: (p) => {
        S.playing.value = p;
        if (p) S.awaitingTap.value = false;
      },
      onError: () => {
        S.awaitingTap.value = true;
      },
    });
    void a.connect(grant.livekit.url, grant.livekit.token, grant.livekit.track);
    audio.current = a;
  }

  function handleMessage(message: ServerMessage): void {
    switch (message.t) {
      case 'hello':
        if (message.deviceCode) S.deviceCode.value = message.deviceCode;
        break;
      case 'state':
        S.service.value = message.service;
        break;
      case 'text':
        if (message.language === S.language.value) S.transcript.value = message.text;
        break;
      case 'source-text':
        S.sourceText.value = message.text;
        break;
      case 'song':
        S.song.value = { title: message.title, section: message.section, text: message.text, nextLabel: message.nextLabel };
        break;
      case 'song-clear':
        S.song.value = null;
        break;
      case 'signal':
        S.banner.value = { id: message.id, text: message.text };
        if (bannerTimer.current !== null) clearTimeout(bannerTimer.current);
        bannerTimer.current = setTimeout(() => {
          S.banner.value = null;
        }, Math.max(1500, message.leavesInMs));
        break;
      case 'signal-cancel':
        if (S.banner.value?.id === message.id) S.banner.value = null;
        break;
      case 'message':
        S.operatorMessage.value = message.text;
        if (messageTimer.current !== null) clearTimeout(messageTimer.current);
        messageTimer.current = setTimeout(() => {
          S.operatorMessage.value = null;
        }, 20_000);
        break;
      case 'command':
        handleCommand(message.command);
        break;
    }
  }

  function handleCommand(command: string): void {
    switch (command) {
      case 'reload':
        location.reload();
        break;
      case 'low-bandwidth':
        S.lowBandwidth.value = true;
        break;
      case 'switch-text':
        S.showText.value = true;
        break;
      case 'reconnect':
        realtime.current?.close();
        realtime.current?.start();
        break;
    }
  }

  async function togglePlay(): Promise<void> {
    const a = audio.current;
    if (!a) return;
    if (a.wantsPlaying) {
      a.pause();
    } else {
      await startAudio(a);
    }
  }

  async function startAudio(a: ListenerAudio): Promise<void> {
    await a.play();
    releaseWakeLock.current ??= await requestWakeLock();
  }

  function changeLanguage(): void {
    realtime.current?.close();
    audio.current?.close();
    realtime.current = null;
    audio.current = null;
    S.playing.value = false;
    S.awaitingTap.value = false;
    S.song.value = null;
    S.phase.value = 'choose';
  }

  function toggleText(on: boolean): void {
    S.showText.value = on;
    savePrefs(slug.current, { ...loadPrefs(slug.current), text: on });
  }
  function toggleSongVoice(on: boolean): void {
    S.songVoice.value = on;
    savePrefs(slug.current, { ...loadPrefs(slug.current), songVoice: on });
  }

  function reportProblem(): void {
    const langState = S.currentLanguageState();
    realtime.current?.reportProblem({
      userAgent: navigator.userAgent,
      playing: S.playing.value,
      connected: S.connected.value,
      lowBandwidth: S.lowBandwidth.value,
      language: S.language.value,
      languageActive: langState?.active ?? null,
    });
    S.problemSent.value = true;
  }

  function teardown(): void {
    realtime.current?.close();
    audio.current?.close();
    releaseWakeLock.current?.();
    if (bannerTimer.current !== null) clearTimeout(bannerTimer.current);
    if (messageTimer.current !== null) clearTimeout(messageTimer.current);
  }

  // ── Render ────────────────────────────────────────────────────────────
  const p = S.phase.value;
  if (p === 'loading') return <main class="lv lv--loading" aria-busy="true" />;
  if (p === 'error') {
    return (
      <main class="lv lv--error">
        <p>{S.errorMessage.value}</p>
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
    return <Waiting onChangeLanguage={changeLanguage} />;
  }
  return (
    <Listen
      onTogglePlay={() => void togglePlay()}
      onTapToHear={() => {
        const a = audio.current;
        if (a) void startAudio(a);
      }}
      onChangeLanguage={changeLanguage}
      onToggleText={toggleText}
      onToggleSongVoice={toggleSongVoice}
      onProblem={reportProblem}
    />
  );
}
