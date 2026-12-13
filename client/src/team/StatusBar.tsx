/**
 * The operator's status bar while the service runs (inspection step 8): one
 * strip that stays at the top of the screen while scrolling, with the session
 * state and listener count, and the alerts an operator must not miss (see
 * status-alerts.ts). Each alert links to the card where it is dealt with.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EventLanguage, ListenerInfo, ServiceSnapshot } from './api.ts';
import { hasProblem } from './ListenerDetail.tsx';
import type { OperatorMic } from './mic.ts';
import { MIC_SILENT_MS, statusAlerts, type StatusAlert } from './status-alerts.ts';
import { t, tCount } from './i18n.ts';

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
    case 'micNotSending':
      return t('bar.micNotSending');
    case 'micSilent':
      return t('bar.micSilent', { seconds: Math.round(MIC_SILENT_MS / 1000) });
    case 'langDown':
      return t('bar.langDown', { languages: names });
    case 'langWaiting':
      return t('bar.langWaiting', { languages: names });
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
  /** "42 de minute", as the page heading says it. */
  readonly duration: string;
}

export function StatusBar({ service, languages, listeners, mic, linkLost, duration }: StatusBarProps): JSX.Element {
  const micSilent = useMicSilent(mic);
  const alerts = statusAlerts({ linkLost, service, troubled: listeners.filter(hasProblem).length, micSending: mic.sending.value, micSilent });
  return (
    <section class="tm-statusbar" aria-label={t('bar.label')}>
      <p class="tm-statusbar__state">
        <span class={linkLost ? 'tm-statusbar__dot is-problem' : 'tm-statusbar__dot'} aria-hidden="true" />
        <span>{t('bar.live', { duration })}</span>
        <span class="tm-statusbar__count">{tCount('listeners', listeners.length)}</span>
      </p>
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
    </section>
  );
}
