/**
 * LIVE-STATUS: "Stare live", the operator's status card. Compact: one line per
 * part of the live path (microphone, connection to LiveKit, each language being
 * translated, listeners, songs, a demo's minutes, the engine-minutes used today), each green / amber / red with
 * words and a mark, never colour alone. "Detalii" opens the figures behind each
 * line and the timeline of the last 30 live events, which "Copiază" copies as
 * text.
 *
 * The microphone, the connection and the listeners come from this page (the
 * team app's live session); the languages, the timeline, the song and the demo
 * from GET /api/live/status, read every few seconds while the page is visible.
 * Owner and Operator only: a guest never gets this screen, and the server
 * refuses them the figures (403 guest).
 *
 * The same component is shown inside the worship app's translation panel
 * (WorshipPanel.tsx), framed from this app: it is not built twice.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Icon, type IconName } from '../ui/index.ts';
import { api } from './api.ts';
import type { LiveSession } from './live-session.ts';
import type { OperatorMic } from './mic.ts';
import { demoRow, linkRow, listenersRow, micRow, silenceRow, songsRow, streamRow, timeline, usageRow, copyText, worst, type LiveStatusView, type Row, type Tone } from './live-status.ts';
import { t, teamLang } from './i18n.ts';

/** How often the server's part is read while the card is on screen. */
const POLL_MS = 3000;
const TONE_ICON: Readonly<Record<Tone, IconName>> = { ok: 'check', warn: 'alert', bad: 'close', idle: 'dot' };

function useLiveStatus(enabled: boolean): LiveStatusView | null {
  const [view, setView] = useState<LiveStatusView | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const read = (): void => {
      if (document.visibilityState !== 'visible') return;
      void api
        .liveStatus()
        .then((v) => {
          if (alive) setView(v);
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, POLL_MS);
    document.addEventListener('visibilitychange', read);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [enabled]);
  return view;
}

function ToneMark({ tone }: { tone: Tone }): JSX.Element {
  return (
    <span class={`ls-mark is-${tone}`}>
      <Icon name={TONE_ICON[tone]} size={16} />
      <span class="ls-sr">{t(`ls.tone.${tone}`)}: </span>
    </span>
  );
}

function RowLine({ name, row, open }: { name: string; row: Row; open: boolean }): JSX.Element {
  return (
    <li class={`ls-row is-${row.tone}`}>
      <ToneMark tone={row.tone} />
      <span class="ls-row__name">{name}</span>
      <span class="ls-row__text">{row.summary}</span>
      {open && row.details.length > 0 ? (
        <ul class="ls-row__details">
          {row.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export interface LiveStatusCardProps {
  readonly session: LiveSession<OperatorMic>;
  /** The church's name, at the top of the copied timeline. */
  readonly churchName: string;
  /** Inside the worship app's panel: no card frame of its own. */
  readonly framed?: boolean;
}

export function LiveStatusCard({ session, churchName, framed = true }: LiveStatusCardProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const running = session.running.value;
  const view = useLiveStatus(running);
  const { mic } = session;
  const service = session.service.value;

  const deviceName = ((): string | null => {
    const id = mic.deviceId.value;
    const found = mic.devices.value.find((d) => d.deviceId === id);
    return found !== undefined && found.label !== '' ? found.label : null;
  })();
  const sending = mic.sending.value;
  const micLine = micRow(
    {
      permission: mic.permission.value,
      sending,
      retrying: mic.retrying.value,
      hasSignal: mic.hasSignal.value,
      muted: mic.trackMuted.value,
      level: mic.level.value,
      device: deviceName,
      sendsHere: session.micTurn.value,
    },
    t,
  );
  const link = mic.link.value;
  const linkLine = linkRow({ ...link, reconnects: mic.reconnects.value, inRoom: sending === 'sending' }, t);
  const streams = (view?.streams ?? []).map((s) => streamRow(s, t));
  const listeners = listenersRow(session.roster.value, t);
  const songs = view !== null ? songsRow(view.songs, service?.songOriginal === true, t) : null;
  const demo = view !== null ? demoRow(view.demo, t) : null;
  const usage = usageRow(view?.usage, teamLang.value, t);
  const silence = silenceRow(view?.silence, t);
  const lines = view !== null ? timeline(view.events, t, 30) : [];

  const tones: Tone[] = [micLine.tone, linkLine.tone, ...streams.map((s) => s.tone), listeners.tone];
  if (songs) tones.push(songs.tone);
  if (demo) tones.push(demo.tone);
  if (usage) tones.push(usage.tone);
  const overall = worst(tones);

  const copy = (): void => {
    const heading = t('ls.timeline.heading', { church: churchName, time: new Date().toLocaleString() });
    const text = copyText(heading, lines);
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied('yes');
      })
      .catch(() => {
        setCopied('failed');
      });
    setTimeout(() => {
      setCopied('no');
    }, 2500);
  };

  const body = (
    <>
      <div class="ls-head">
        <h3 class="ls-title">
          <ToneMark tone={overall} />
          <span>{t('ls.title')}</span>
        </h3>
        <Button
          variant="secondary"
          class="ls-toggle"
          aria-expanded={open}
          aria-controls="ls-body"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? t('ls.less') : t('ls.more')}
        </Button>
      </div>
      <div id="ls-body">
        <ul class="ls-rows">
          <RowLine name={t('ls.mic')} row={micLine} open={open} />
          <RowLine name={t('ls.link')} row={linkLine} open={open} />
          {streams.length === 0 ? (
            <RowLine name={t('ls.engine')} row={{ tone: 'idle', summary: view === null ? t('app.loading') : t('ls.engine.none'), details: [] }} open={open} />
          ) : (
            streams.map((s) => <RowLine key={s.label} name={`${t('ls.engine')} ${s.label}`} row={s} open={open} />)
          )}
          {silence ? <RowLine name={t('ls.silence')} row={silence} open={open} /> : null}
          <RowLine name={t('ls.listeners')} row={listeners} open={open} />
          {songs ? <RowLine name={t('ls.songs')} row={songs} open={open} /> : null}
          {demo ? <RowLine name={t('ls.demo')} row={demo} open={open} /> : null}
          {usage ? <RowLine name={t('ls.usage')} row={usage} open={open} /> : null}
        </ul>
        {open ? (
          <section class="ls-timeline" aria-label={t('ls.timeline')}>
            <div class="ls-timeline__head">
              <h4 class="ls-subtitle">{t('ls.timeline')}</h4>
              <Button variant="secondary" icon="copy" onClick={copy} disabled={lines.length === 0}>
                {copied === 'yes' ? t('ls.copied') : t('ls.copy')}
              </Button>
            </div>
            {copied === 'failed' ? (
              <p class="tm-error" role="alert">
                {t('ls.copyFailed')}
              </p>
            ) : null}
            {lines.length === 0 ? (
              <p class="tm-muted">{t('ls.timeline.empty')}</p>
            ) : (
              <ol class="ls-lines">
                {lines.map((line, i) => (
                  <li key={`${String(i)}-${line}`}>{line}</li>
                ))}
              </ol>
            )}
          </section>
        ) : null}
      </div>
    </>
  );
  return framed ? (
    <section class={`sv-card ls is-${overall}`} id="tm-card-status" aria-label={t('ls.title')}>
      {body}
    </section>
  ) : (
    <section class={`ls ls--bare is-${overall}`} aria-label={t('ls.title')}>
      {body}
    </section>
  );
}
