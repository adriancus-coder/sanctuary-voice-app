/**
 * "Listen to the translation": the operator hears one running stream in this
 * browser (headphones), louder if needed, with the peaks held by a limiter.
 * Self-contained: the live screen only places it. The audio lives in
 * monitor.ts, the rules in monitor-logic.ts.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, Card, LevelMeter } from '../ui/index.ts';
import type { ServiceSnapshot } from './api.ts';
import { OperatorMonitor, type MonitorLink } from './monitor.ts';
import {
  LIMITING_SHOWN_FROM_DB,
  boostDb,
  monitorStatus,
  parseSavedVolume,
  runningStreams,
  sameStream,
  stepVolume,
  streamKeyOf,
  MAX_VOLUME,
  type MonitorStatus,
  type MonitorStream,
} from './monitor-logic.ts';
import { voiceLabelKey } from '../../../src/lib/voices.ts';
import { languageInTeamLang, t } from './i18n.ts';

const VOLUME_KEY = 'sv.monitor.volume';
const METER_MS = 80;

function savedVolume(): number {
  try {
    return parseSavedVolume(localStorage.getItem(VOLUME_KEY));
  } catch {
    return parseSavedVolume(null);
  }
}
function saveVolume(percent: number): void {
  try {
    localStorage.setItem(VOLUME_KEY, String(percent));
  } catch {
    /* private mode: the volume just starts at 100 % next time */
  }
}

const STATUS_KEY: Record<Exclude<MonitorStatus, 'off' | 'playing'>, string> = {
  connecting: 'monitor.status.connecting',
  reconnecting: 'monitor.status.reconnecting',
  'not-running': 'monitor.status.notRunning',
  capped: 'monitor.status.capped',
  halted: 'monitor.status.halted',
  'waiting-voice': 'monitor.status.waitingVoice',
  'same-language': 'monitor.status.sameLanguage',
  'engine-reconnecting': 'monitor.status.engineReconnecting',
  'waiting-track': 'monitor.status.waitingTrack',
  muted: 'monitor.status.muted',
};

const valueOf = (s: MonitorStream): string => streamKeyOf(s);
const nameOf = (s: MonitorStream): { language: string; voice: string } => ({ language: languageInTeamLang(s.language), voice: t(voiceLabelKey(s.voice)) });

export function MonitorCard({ service }: { service: ServiceSnapshot }): JSX.Element {
  const running = runningStreams(service);
  const [chosen, setChosen] = useState<MonitorStream | null>(null);
  const [on, setOn] = useState(false);
  const [link, setLink] = useState<MonitorLink>('connecting');
  const [hasTrack, setHasTrack] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(savedVolume);
  const [reading, setReading] = useState({ level: 0, limitingDb: 0 });
  const [needsTap, setNeedsTap] = useState(false);
  const monitor = useRef<OperatorMonitor | null>(null);

  // Until the operator picks, follow the first running stream; a picked one is kept even while it is stopped.
  const current = running.find((s) => sameStream(s, chosen)) ?? chosen ?? running[0] ?? null;
  const options = current !== null && !running.some((s) => sameStream(s, current)) ? [...running, current] : running;

  useEffect(() => () => {
    monitor.current?.close();
    monitor.current = null;
  }, []);

  const currentKey = current !== null ? streamKeyOf(current) : null;
  useEffect(() => {
    monitor.current?.choose(on ? currentKey : null);
  }, [on, currentKey]);

  useEffect(() => {
    if (!on) {
      setReading({ level: 0, limitingDb: 0 });
      return undefined;
    }
    const timer = setInterval(() => {
      const m = monitor.current;
      if (!m) return;
      setReading(m.reading());
      setNeedsTap(m.needsTap);
    }, METER_MS);
    return () => {
      clearInterval(timer);
    };
  }, [on]);

  const start = (): void => {
    // Inside the tap: the audio context is made and woken here (iOS Safari needs that).
    const m =
      monitor.current ??
      new OperatorMonitor({
        onLink: setLink,
        onTrack: setHasTrack,
      });
    monitor.current = m;
    m.setVolume(volume);
    m.setMuted(muted);
    m.unlock();
    setOn(true);
    void m.start();
  };
  const stop = (): void => {
    monitor.current?.close();
    monitor.current = null;
    setOn(false);
    setHasTrack(false);
    setLink('connecting');
    setNeedsTap(false);
  };
  const changeVolume = (direction: 1 | -1): void => {
    const next = stepVolume(volume, direction);
    setVolume(next);
    saveVolume(next);
    monitor.current?.setVolume(next);
  };
  const toggleMute = (): void => {
    const next = !muted;
    setMuted(next);
    monitor.current?.setMuted(next);
  };

  const status = monitorStatus({ service, chosen: current, on, link, hasTrack, mutedLocally: muted });
  const statusText = status === 'off' ? null : status === 'playing' && current !== null ? t('monitor.status.playing', nameOf(current)) : status === 'playing' ? null : t(STATUS_KEY[status]);
  const boost = boostDb(volume);

  return (
    <Card title={t('monitor.title')} icon="headphones" class="tm-monitor">
      <p class="tm-muted">{t('monitor.intro')}</p>

      {options.length === 0 ? (
        <p class="tm-muted tm-gap-top">{t('monitor.noneRunning')}</p>
      ) : (
        <label class="tm-select tm-gap-top">
          <span class="tm-select__label">{t('monitor.stream')}</span>
          <select
            value={current !== null ? valueOf(current) : ''}
            onChange={(e) => {
              const picked = options.find((s) => valueOf(s) === e.currentTarget.value);
              if (picked) setChosen(picked);
            }}
          >
            {options.map((s) => (
              <option key={valueOf(s)} value={valueOf(s)}>
                {running.some((r) => sameStream(r, s)) ? t('monitor.streamOption', nameOf(s)) : t('monitor.stopped', nameOf(s))}
              </option>
            ))}
          </select>
        </label>
      )}

      {!on ? (
        options.length > 0 ? (
          <>
            <p class="tm-warning">{t('monitor.headphones')}</p>
            <div class="tm-row tm-gap-top">
              <Button variant="secondary" onClick={start}>
                {t('monitor.start')}
              </Button>
            </div>
          </>
        ) : null
      ) : (
        <>
          <LevelMeter level={muted ? 0 : reading.level} label={t('monitor.level')} tone={status === 'playing' ? 'ok' : 'accent'} />
          {statusText !== null ? (
            <p class={['tm-status', status === 'playing' ? 'is-ok' : '', status === 'reconnecting' || status === 'capped' || status === 'halted' ? 'is-bad' : ''].filter(Boolean).join(' ')} aria-live="polite">
              {statusText}
            </p>
          ) : null}
          {reading.limitingDb >= LIMITING_SHOWN_FROM_DB ? <p class="tm-muted tm-small">{t('monitor.limiting', { db: Math.round(reading.limitingDb) })}</p> : null}
          {needsTap ? (
            <div class="tm-row tm-gap-top">
              <Button variant="primary" onClick={start}>
                {t('monitor.resume')}
              </Button>
            </div>
          ) : null}

          <p class="tm-select__label tm-gap-top">{t('monitor.volume')}</p>
          <div class="tm-row" role="group" aria-label={t('monitor.volume')}>
            <Button
              variant="outline"
              aria-label={t('monitor.quieter')}
              disabled={volume <= 0}
              onClick={() => {
                changeVolume(-1);
              }}
            >
              −
            </Button>
            <p class="tm-status" aria-live="polite">
              <strong>{t('monitor.volumeValue', { percent: volume })}</strong>
            </p>
            <Button
              variant="outline"
              aria-label={t('monitor.louder')}
              disabled={volume >= MAX_VOLUME}
              onClick={() => {
                changeVolume(1);
              }}
            >
              +
            </Button>
          </div>
          {boost > 0 ? <p class="tm-muted tm-small">{t('monitor.boost', { db: boost })}</p> : null}

          <div class="tm-row tm-gap-top">
            <Button variant="secondary" onClick={toggleMute} aria-pressed={muted}>
              {muted ? t('monitor.unmute') : t('monitor.mute')}
            </Button>
            <Button variant="ghost" onClick={stop}>
              {t('monitor.stop')}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
