/**
 * Screen 7 — line-out: one language's translated audio for the mixer.
 *
 * Opened from the team's link (`/<church>/line-out/<language>?k=<key>`) on the
 * device wired to the sound desk. Dark, because it stays on in the room. It
 * shows no translation text: only what is being sent and whether it is healthy.
 * The sound starts on a tap (browsers require one) and then comes back by
 * itself after any interruption.
 */
import './lineout.css';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Balance, BrandMark, Button, Flag, LevelMeter } from '../ui/index.ts';
import { fetchChurch, type ChurchInfo, type ListenGrant } from '../listener/api.ts';
import { ListenerAudio, requestWakeLock, type AudioLink } from '../listener/audio.ts';
import { RealtimeClient, streamOf, type ServiceSnapshot } from '../listener/realtime.ts';
import { languageInTeamLang, loadTeamStrings, stringsReady, t } from '../team/i18n.ts';
import { keepSoundAlive, letSoundRest } from '../native.ts';
import { clampBalance, DEFAULT_BALANCE } from '../../../src/lib/song-mix.ts';
import { SongReadings } from '../../../src/lib/song-reading.ts';

type Problem = 'bad-link' | 'no-audio' | 'no-church';
const RETRY_MS = 4000;
const METER_MS = 80;
/** Above this the meter counts as "sound is going out" (about −48 dB). */
const SOUND_FLOOR = 0.2;
/** The longest a song section's voice may play. */
const SONG_VOICE_MAX_MS = 60_000;

interface Place {
  readonly slug: string;
  readonly language: string | null;
  readonly key: string;
}
function readPlace(): Place {
  const [slug = '', , language] = location.pathname.split('/').filter(Boolean);
  return { slug, language: language ?? null, key: new URLSearchParams(location.search).get('k') ?? '' };
}

const storeKey = (slug: string): string => `sv:line-out:${slug}`;
function savedDevice(slug: string): string | null {
  try {
    return localStorage.getItem(storeKey(slug));
  } catch {
    return null;
  }
}
function saveDevice(slug: string, code: string): void {
  try {
    localStorage.setItem(storeKey(slug), code);
  } catch {
    /* private mode: a new code each time is fine */
  }
}

/** The balance between the mixer's sound and the voice at songs, kept on this device. */
const balanceKey = (slug: string): string => `sv:line-out:${slug}:balance`;
function savedBalance(slug: string): number {
  try {
    const saved = localStorage.getItem(balanceKey(slug));
    return saved === null ? DEFAULT_BALANCE : clampBalance(Number(saved));
  } catch {
    return DEFAULT_BALANCE;
  }
}
function saveBalance(slug: string, value: number): void {
  try {
    localStorage.setItem(balanceKey(slug), String(value));
  } catch {
    /* private mode: the middle each time is fine */
  }
}

async function join(place: Place, language: string): Promise<ListenGrant | Problem | 'retry'> {
  try {
    const device = savedDevice(place.slug);
    const res = await fetch(`/api/churches/${encodeURIComponent(place.slug)}/line-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language, key: place.key, ...(device !== null ? { deviceCode: device } : {}) }),
    });
    if (res.status === 403 || res.status === 400) return 'bad-link';
    if (res.status === 404) return 'no-church';
    if (res.status === 503) return 'no-audio';
    if (!res.ok) return 'retry';
    return (await res.json()) as ListenGrant;
  } catch {
    return 'retry';
  }
}

export function LineOut(): JSX.Element {
  const [place, setPlace] = useState(readPlace);
  const [church, setChurch] = useState<ChurchInfo | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    void loadTeamStrings();
    fetchChurch(place.slug)
      .then(setChurch)
      .catch(() => {
        setProblem('no-church');
      });
  }, [place.slug]);

  if (!stringsReady.value || (!church && problem === null)) return <main class="lo" aria-busy="true" />;
  if (problem !== null || !church) return <Stopped problem={problem ?? 'no-church'} />;

  const language = church.languages.find((l) => l.code === place.language)?.code ?? null;
  const choose = (code: string | null): void => {
    const path = `/${place.slug}/line-out${code !== null ? `/${code}` : ''}${location.search}`;
    history.replaceState(null, '', path);
    setPlace(readPlace());
  };
  if (language === null) return <Choose church={church} onChoose={choose} />;
  return (
    <Output
      key={language}
      place={place}
      language={language}
      showFlags={church.showFlags !== false}
      songOriginal={church.songOriginal === true}
      onProblem={setProblem}
      onChangeLanguage={() => {
        choose(null);
      }}
    />
  );
}

function Stopped({ problem }: { problem: Problem }): JSX.Element {
  const line = problem === 'bad-link' ? t('out.badLink') : problem === 'no-audio' ? t('out.noAudio') : t('out.noChurch');
  return (
    <main class="lo lo--center">
      <p class="lo__label">
        <BrandMark size={28} />
        {t('out.title')}
      </p>
      <p class="lo__problem" role="alert">
        {line}
      </p>
    </main>
  );
}

function Choose({ church, onChoose }: { church: ChurchInfo; onChoose: (code: string) => void }): JSX.Element {
  return (
    <main class="lo">
      <header>
        <p class="lo__label">
          <BrandMark size={28} />
          {t('out.title')}
        </p>
        <h1 class="lo__question">{t('out.choose')}</h1>
      </header>
      <ul class="lo__languages">
        {church.languages.map((l) => (
          <li key={l.code}>
            <button
              type="button"
              class="lo__lang"
              onClick={() => {
                onChoose(l.code);
              }}
            >
              <Flag code={l.code} show={church.showFlags !== false} />
              <span>{languageInTeamLang(l.code)}</span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

interface OutputProps {
  readonly place: Place;
  readonly language: string;
  /** The church's "Arată steaguri la limbi". */
  readonly showFlags: boolean;
  /** The team allows the mixer's own sound at songs. */
  readonly songOriginal: boolean;
  readonly onProblem: (problem: Problem) => void;
  readonly onChangeLanguage: () => void;
}

function Output({ place, language, showFlags, songOriginal, onProblem, onChangeLanguage }: OutputProps): JSX.Element {
  const [on, setOn] = useState(false);
  const [link, setLink] = useState<AudioLink | 'connecting'>('connecting');
  const [channel, setChannel] = useState(false);
  const [service, setService] = useState<ServiceSnapshot | null>(null);
  const [level, setLevel] = useState(0);
  const [awake, setAwake] = useState(false);
  const audio = useRef<ListenerAudio | null>(null);
  const realtime = useRef<RealtimeClient | null>(null);
  const wanted = useRef(false);
  const [balance, setBalance] = useState(() => savedBalance(place.slug));
  const balanceNow = useRef(balance);
  const original = useRef(false);
  const readings = useRef(new SongReadings());
  const songHash = useRef<string | null>(null);

  // Join, and join again by itself whenever the audio connection gives up.
  useEffect(() => {
    const life = { closed: false };
    const alive = (): boolean => !life.closed;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const connect = async (): Promise<void> => {
      const grant = await join(place, language);
      if (!alive()) return;
      if (grant === 'retry') {
        setLink('reconnecting');
        retry = setTimeout(() => void connect(), RETRY_MS);
        return;
      }
      if (typeof grant === 'string') {
        onProblem(grant);
        return;
      }
      saveDevice(place.slug, grant.deviceCode);
      // The app's own channel reconnects by itself and is opened once; only the audio is joined again.
      if (!realtime.current) {
        const channelClient = new RealtimeClient(grant.realtimePath, {
          onMessage: (message) => {
            if (message.t === 'state') {
              setService(message.service);
              // The mixer's own sound plays while the server sends it: only during a song.
              original.current = message.service.songOriginal === true;
              audio.current?.setOriginal(original.current);
            }
            if (message.t === 'command' && message.command === 'reload') location.reload();
            // The voice reads each new section of a song once, as it appears; the music goes down under it.
            if (message.t === 'song') {
              const player = audio.current;
              const read = wanted.current && readings.current.shouldRead(message.title, message.hash, message.audioUrl !== null);
              if (read && message.audioUrl !== null) {
                player?.stopCue();
                void player?.playCue(message.audioUrl, SONG_VOICE_MAX_MS, 'song');
              } else if (songHash.current !== message.hash) player?.stopCue();
              songHash.current = message.hash;
            }
            if (message.t === 'song-clear') {
              songHash.current = null;
              readings.current.clear();
              audio.current?.stopCue();
            }
          },
          onConnectedChange: setChannel,
        });
        realtime.current = channelClient;
        channelClient.start();
      }

      audio.current?.close();
      const player = new ListenerAudio({
        onLink: (state) => {
          if (!alive()) return;
          setLink(state);
          if (state === 'disconnected') retry = setTimeout(() => void connect(), RETRY_MS);
        },
      });
      audio.current = player;
      player.setBalance(balanceNow.current);
      player.setOriginal(original.current);
      await player.connect(grant.livekit.url, grant.livekit.token, grant.livekit.track);
      if (alive() && wanted.current) void player.play();
    };
    void connect();
    return () => {
      life.closed = true;
      if (retry !== null) clearTimeout(retry);
      audio.current?.close();
      audio.current = null;
      realtime.current?.close();
      realtime.current = null;
    };
  }, [place, language, onProblem]);

  // The meter, and what the team sees about this output.
  useEffect(() => {
    if (!on) {
      setLevel(0);
      return undefined;
    }
    const meter = setInterval(() => {
      setLevel(audio.current?.level() ?? 0);
    }, METER_MS);
    return () => {
      clearInterval(meter);
    };
  }, [on]);
  useEffect(() => {
    const report = (): void => {
      realtime.current?.reportState({ playing: on && link === 'connected', on, visible: document.visibilityState === 'visible', mode: 'line-out' });
    };
    report();
    const timer = setInterval(report, 5000);
    return () => {
      clearInterval(timer);
    };
  }, [on, channel, link]);

  // In the Android app the output keeps sounding with the screen off.
  useEffect(() => {
    if (!on) return undefined;
    void keepSoundAlive('', t('out.title'));
    return () => void letSoundRest();
  }, [on]);

  // Keep the screen on while the sound is on; the lock is lost when the page is hidden, so take it again.
  useEffect(() => {
    if (!on) {
      setAwake(false);
      return undefined;
    }
    let release: (() => void) | null = null;
    let ended = false;
    const take = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return;
      release?.();
      release = await requestWakeLock();
      if (ended) release();
      else setAwake('wakeLock' in navigator);
    };
    void take();
    const onVisible = (): void => void take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      ended = true;
      document.removeEventListener('visibilitychange', onVisible);
      release?.();
    };
  }, [on]);

  const changeBalance = (value: number): void => {
    const next = clampBalance(value);
    balanceNow.current = next;
    setBalance(next);
    saveBalance(place.slug, next);
    audio.current?.setBalance(next);
  };

  const toggle = (): void => {
    const next = !on;
    wanted.current = next;
    setOn(next);
    if (next) void audio.current?.play();
    else audio.current?.pause();
  };

  const mine = streamOf(service, language);
  const connected = link === 'connected' && channel;
  const sounding = level > SOUND_FLOOR;
  const status = !on
    ? t('out.off')
    : !connected
      ? t('out.connecting')
      : service?.running !== true
        ? t('out.notStarted')
        : service.halted === true && mine?.active !== true
          ? t('out.paused')
        : mine?.muted === true
          ? t('out.sameLanguage')
          : service.songOriginal === true
            ? t('out.atSong')
            : sounding
              ? t('out.sending')
              : t('out.silence');

  return (
    <main class="lo">
      <header>
        <p class="lo__label">
          <BrandMark size={28} />
          {t('out.title')}
        </p>
        <h1 class="lo__language">
          <span>{languageInTeamLang(language)}</span>
          <Flag code={language} show={showFlags} />
        </h1>
      </header>

      <section class="lo__signal" aria-live="polite">
        <LevelMeter level={level} label={t('out.level')} tone={sounding ? 'ok' : 'accent'} />
        <p class={['lo__status', on && connected && sounding ? 'is-sending' : ''].filter(Boolean).join(' ')}>{status}</p>
      </section>

      <dl class="lo__rows">
        <div>
          <dt>{t('out.row.connection')}</dt>
          <dd class={connected ? 'is-good' : ''}>{connected ? t('out.connection.good') : link === 'connecting' ? t('out.connecting') : t('out.connection.retrying')}</dd>
        </div>
        <div>
          <dt>{t('out.row.ifDropped')}</dt>
          <dd>{t('out.ifDropped.value')}</dd>
        </div>
        <div>
          <dt>{t('out.row.screen')}</dt>
          <dd>{awake || !on ? t('out.screen.on') : t('out.screen.unknown')}</dd>
        </div>
      </dl>

      {songOriginal || service?.songOriginal === true ? (
        <section class="lo__songs">
          <Balance value={balance} onChange={changeBalance} label={t('out.songs')} start={t('out.songsMusic')} end={t('out.songsVoice')} />
          <p class="lo__hint">{t('out.songsHint')}</p>
        </section>
      ) : null}

      <p class="lo__hint">{t('out.wiring')}</p>

      <div class="lo__actions">
        <Button variant={on ? 'outline' : 'primary'} size="lg" block onClick={toggle}>
          {on ? t('out.stop') : t('out.start')}
        </Button>
        <Button variant="ghost" size="lg" block onClick={onChangeLanguage}>
          {t('out.changeLanguage')}
        </Button>
      </div>
    </main>
  );
}
