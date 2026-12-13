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

export function FixDelayButton({ language, deviceCode, connId, eligible, variant = 'secondary' }: FixDelayProps): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (result === null && error === null) return;
    const timer = setTimeout(() => {
      setResult(null);
      setError(null);
    }, 6000);
    return () => {
      clearTimeout(timer);
    };
  }, [result, error]);

  const fix = (): void => {
    setBusy(true);
    setError(null);
    setResult(null);
    void api
      .fixDelay({ ...(language !== undefined ? { language } : {}), ...(deviceCode !== undefined ? { deviceCode } : {}), ...(connId !== undefined ? { connId } : {}) })
      .then((r) => {
        setResult(r.done.length > 0 ? r.done.map((d: DelayFix) => t(`fixDelay.done.${d}`)).join(' · ') : t('fixDelay.nothing'));
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (!eligible && !busy && result === null && error === null) return null;
  return (
    <span class="tm-fixdelay" aria-live="polite">
      {eligible || busy ? (
        <Button variant={variant} icon="refresh" disabled={busy} onClick={fix}>
          {busy ? t('fixDelay.working') : t('fixDelay.action')}
        </Button>
      ) : null}
      {result !== null ? <span class="tm-state__note">{result}</span> : null}
      {error !== null ? <span class="tm-error">{error}</span> : null}
    </span>
  );
}
