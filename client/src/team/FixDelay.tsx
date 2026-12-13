/**
 * "Repară întârzierea": one tap, from the operator's phone too, when the delay
 * reads high. The server looks at which part is long and fixes that part:
 * jumps the language to the live edge, restarts its translation, and/or
 * reconnects the one phone. The button then says what was done.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../ui/index.ts';
import { api, type DelayFix } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';
import { fixOutcomes, SHOW_MS } from './fix-outcomes.ts';

export interface FixDelayProps {
  /** A whole language (the languages card) … */
  readonly language?: string;
  /** … or one listener (its row and its details). */
  readonly deviceCode?: string;
  /** The tapped row's connection, when one phone has two tabs open. */
  readonly connId?: string;
  /**
   * Whether the delay reads high enough to offer the button. The component
   * stays mounted either way, so what a fix did is still shown after the
   * delay drops and the button goes away.
   */
  readonly eligible: boolean;
  readonly variant?: 'secondary' | 'outline';
}

export function FixDelayButton({ language, deviceCode, connId, eligible, variant = 'secondary' }: FixDelayProps): JSX.Element | null {
  // Per phone and language: survives the phone's reconnect (a new connection),
  // but a second tab of the same phone in another language does not show it.
  const key = deviceCode !== undefined ? `device:${deviceCode}:${language ?? ''}` : `language:${language ?? ''}`;
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const outcome = fixOutcomes.get(key);

  // Any button for this phone or language shows a new outcome, including one
  // that mounted after the fix was sent (the phone's row after a reconnect).
  const rendered = useRef(outcome);
  rendered.current = outcome;
  useEffect(() => {
    const rerender = (): void => {
      setTick((n) => n + 1);
    };
    const unsubscribe = fixOutcomes.subscribe(rerender);
    // An outcome that landed between this render and the subscription would
    // otherwise be missed: look again now that we are subscribed.
    if (fixOutcomes.get(key) !== rendered.current) rerender();
    return unsubscribe;
  }, [key]);

  // Re-render once the outcome expires, so it goes away on its own.
  useEffect(() => {
    if (outcome === null) return;
    const timer = setTimeout(
      () => {
        setTick((n) => n + 1);
      },
      Math.max(0, SHOW_MS - (Date.now() - outcome.atMs)),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [outcome]);

  const record = (text: string, isError: boolean): void => {
    fixOutcomes.set(key, text, isError);
  };

  const fix = (): void => {
    setBusy(true);
    fixOutcomes.clear(key);
    void api
      .fixDelay({ ...(language !== undefined ? { language } : {}), ...(deviceCode !== undefined ? { deviceCode } : {}), ...(connId !== undefined ? { connId } : {}) })
      .then((r) => {
        const parts = [...r.done.map((d: DelayFix) => t(`fixDelay.done.${d}`)), ...r.failed.map((d: DelayFix) => t(`fixDelay.failed.${d}`))];
        record(parts.length > 0 ? parts.join(' · ') : t('fixDelay.nothing'), r.failed.length > 0);
      })
      .catch((err: unknown) => {
        record(errorText(err), true);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (!eligible && !busy && outcome === null) return null;
  return (
    <span class="tm-fixdelay" aria-live="polite">
      {eligible || busy ? (
        <Button variant={variant} icon="refresh" disabled={busy} onClick={fix}>
          {busy ? t('fixDelay.working') : t('fixDelay.action')}
        </Button>
      ) : null}
      {outcome !== null ? <span class={outcome.isError ? 'tm-error' : 'tm-state__note'}>{outcome.text}</span> : null}
    </span>
  );
}
