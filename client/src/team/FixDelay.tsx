/**
 * "Repară întârzierea": one tap, from the operator's phone too, when the delay
 * reads high. The server looks at which part is long and fixes that part:
 * jumps the language to the live edge, restarts its translation, and/or
 * reconnects the one phone. The button then says what was done.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button } from '../ui/index.ts';
import { api, type DelayFix } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';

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

/** How long what a fix did stays on screen. */
const SHOW_MS = 6000;

interface Outcome {
  readonly text: string;
  readonly isError: boolean;
  readonly atMs: number;
}

/**
 * What the last fix did, per phone or language, kept outside the component:
 * a reconnect replaces the phone's connection, so its row (keyed by
 * connection) is removed and a new one appears; the new row still shows it.
 */
const outcomes = new Map<string, Outcome>();

function freshOutcome(key: string): Outcome | null {
  const o = outcomes.get(key);
  if (o === undefined) return null;
  if (Date.now() - o.atMs >= SHOW_MS) {
    outcomes.delete(key);
    return null;
  }
  return o;
}

export function FixDelayButton({ language, deviceCode, connId, eligible, variant = 'secondary' }: FixDelayProps): JSX.Element | null {
  const key = deviceCode !== undefined ? `device:${deviceCode}` : `language:${language ?? ''}`;
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const outcome = freshOutcome(key);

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
    outcomes.set(key, { text, isError, atMs: Date.now() });
    setTick((n) => n + 1);
  };

  const fix = (): void => {
    setBusy(true);
    outcomes.delete(key);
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
