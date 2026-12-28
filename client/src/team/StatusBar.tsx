/**
 * The operator's status bar while the service runs (inspection step 8): one
 * strip that stays at the top of the screen while scrolling, with the session
 * state and listener count, and the alerts an operator must not miss (see
 * status-alerts.ts). Each alert links to the card where it is dealt with.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EventLanguage, ListenerInfo, ServiceSnapshot } from './api.ts';
import { hasProblem } from './ListenerDetail.tsx';
import type { OperatorMic } from './mic.ts';
import { MIC_SILENT_MS, statusAlerts, type StatusAlert } from './status-alerts.ts';
import type { EngineUsageView } from './usage.ts';
import { clockText, t, tCount } from './i18n.ts';

/** True once this device's microphone has been sending without any sound for MIC_SILENT_MS. */
function useMicSilent(mic: OperatorMic): boolean {
  const heardAt = useRef(Date.now());
  const [silent, setSilent] = useState(false);
  const sending = mic.sending.value === 'sending';
  const hasSignal = mic.hasSignal.value;
  if (hasSignal || !sending) heardAt.current = Date.now();
  useEffect(() => {
    if (!sending) {
      setSilent(false);
      return;
    }
    const timer = setInterval(() => {
      setSilent(Date.now() - heardAt.current >= MIC_SILENT_MS);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [sending]);
  return silent && !hasSignal;
}

function textOf(alert: StatusAlert, languages: readonly EventLanguage[]): string {
  const names = alert.languages.map((code) => languages.find((l) => l.code === code)?.displayName ?? code).join(', ');
  switch (alert.kind) {
    case 'link':
      return t('bar.linkLost');
    case 'credits':
      return t('bar.credits');
    case 'micNotSending':
      return t('bar.micNotSending');
    case 'micSilent':
      return t('bar.micSilent', { seconds: Math.round(MIC_SILENT_MS / 1000) });
    case 'langDown':
      return t('bar.langDown', { languages: names });
    case 'langWaiting':
      return t('bar.langWaiting', { languages: names });
    case 'songsQuota':
      return t('bar.songsQuota', { time: clockText(alert.until ?? Date.now()) });
    case 'usage':
      return t('bar.usage', { percent: alert.usage?.percent ?? 0, limit: alert.usage?.minutes ?? 0 });
    case 'phones':
      return t('bar.problems', { phones: tCount('phones', alert.count) });
  }
}

export interface StatusBarProps {
  readonly service: ServiceSnapshot;
  readonly languages: readonly EventLanguage[];
  readonly listeners: readonly ListenerInfo[];
  readonly mic: OperatorMic;
  readonly linkLost: boolean;
  /** Song lyrics cannot be translated until about then (ms): the Google key's daily limit. */
  readonly songsSpentUntil: number | null;
  /** GEMINI-SAVE: this month's engine-minutes against the owner's limit. */
  readonly usageWarning: EngineUsageView['warning'];
  /** "42 de minute", as the heading says it. */
  readonly duration: string;
  readonly churchName: string;
  /** "Oprește traducerea" and its confirmation. */
  readonly actions: ComponentChildren;
}

/**
 * The live screen's header and status bar in one: what is happening (running
 * for how long, where, for how many), what needs attention, and the one
 * action that ends it. It stays at the top while the page scrolls.
 */
export function StatusBar({ service, languages, listeners, mic, linkLost, songsSpentUntil, usageWarning, duration, churchName, actions }: StatusBarProps): JSX.Element {
  const micSilent = useMicSilent(mic);
  const alerts = statusAlerts({ linkLost, service, troubled: listeners.filter(hasProblem).length, micSending: mic.sending.value, micSilent, songsSpentUntil, usageWarning });
  // Once the page has scrolled past where the bar starts, it is "stuck" at the top: on a phone it then folds to one line.
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      setStuck(entry !== undefined && !entry.isIntersecting);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <>
    <div ref={sentinel} class="tm-statusbar__sentinel" aria-hidden="true" />
    <header class={stuck ? 'tm-statusbar is-stuck' : 'tm-statusbar'} aria-label={t('bar.label')}>
      <div class="tm-statusbar__head">
        <div class="tm-statusbar__what">
          <h1 class="tm-statusbar__title">
            <span class={linkLost ? 'tm-statusbar__dot is-problem' : 'tm-statusbar__dot'} aria-hidden="true" />
            <span class="tm-statusbar__full">{t('state.running', { duration })}</span>
            <span class="tm-statusbar__short">
              {t('bar.live', { duration })} · {tCount('listeners', listeners.length)}
            </span>
          </h1>
          <p class="tm-statusbar__sub">
            <span>{churchName}</span>
            <span class="tm-statusbar__count">{tCount('listeners', listeners.length)}</span>
          </p>
        </div>
        <div class="tm-statusbar__actions">{actions}</div>
      </div>
      {/* Polite for the usual alerts; a lost link is announced at once (role="alert"). */}
      <ul class="tm-statusbar__alerts" aria-live="polite">
        {alerts.length === 0 ? (
          <li class="tm-statusbar__ok">{t('bar.allGood')}</li>
        ) : (
          alerts.map((a) => (
            <li key={a.kind} role={a.kind === 'link' ? 'alert' : undefined}>
              {a.target !== null ? (
                <a class={`tm-statusbar__alert is-${a.tone}`} href={`#${a.target}`}>
                  {textOf(a, languages)}
                </a>
              ) : (
                <span class={`tm-statusbar__alert is-${a.tone}`}>{textOf(a, languages)}</span>
              )}
            </li>
          ))
        )}
      </ul>
    </header>
    </>
  );
}
