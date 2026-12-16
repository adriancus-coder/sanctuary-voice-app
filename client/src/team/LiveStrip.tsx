/**
 * The slim bar on the Team, Glossary and Settings tabs while a service runs:
 * the translation is live (and for how long), what the microphone of this
 * device is doing with its level, and the way back to Live. Stopping is not
 * here: it stays on the Live tab only.
 */
import type { JSX } from 'preact';
import { LevelMeter } from '../ui/index.ts';
import type { LiveSession } from './live-session.ts';
import type { MicSending, OperatorMic } from './mic.ts';
import { TAB_PATHS } from './nav.ts';
import { durationText, t } from './i18n.ts';
import { teamHref } from './base.ts';

function micText(sending: MicSending): string {
  if (sending === 'sending') return t('strip.micSending');
  if (sending === 'idle') return t('bar.micNotSending');
  return t('strip.micReconnecting');
}

/** Reads the session's signals here, so the meter re-renders this bar only, not the page under it. */
export function LiveStrip({ session }: { session: LiveSession<OperatorMic> }): JSX.Element {
  const duration = durationText(session.service.value?.startedAtMs ?? null, session.now.value);
  const sending = session.mic.sending.value;
  const level = session.mic.level.value;
  const linkLost = session.linkLost.value;
  const ok = sending === 'sending' && !linkLost;
  return (
    <aside class="tm-strip" aria-label={t('bar.label')}>
      <div class="tm-strip__inner">
        <p class="tm-strip__live">
          {/* Not colour alone: the words next to it say what is wrong. */}
          <span class={ok ? 'tm-strip__dot' : 'tm-strip__dot is-problem'} aria-hidden="true" />
          <span>{t('bar.live', { duration })}</span>
        </p>
        <p class={sending === 'sending' ? 'tm-strip__mic' : 'tm-strip__mic is-problem'}>
          <span>{linkLost ? t('bar.linkLost') : micText(sending)}</span>
          {sending === 'sending' ? (
            <span class="tm-strip__meter">
              <LevelMeter level={level} label={t('strip.micLevel')} tone="ok" segments={10} />
            </span>
          ) : null}
        </p>
        <a class="sv-btn sv-btn--primary sv-btn--md tm-strip__back" href={teamHref(TAB_PATHS.translate)}>
          {t('strip.back')}
        </a>
      </div>
    </aside>
  );
}
