/**
 * SILENCE-GENTLE: "Economie la liniște" in Setări → Consum: how soon the
 * microphone is held back when nobody speaks. The owner chooses, saved at once
 * and followed by a running translation; the operator sees what is chosen.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { SILENCE_MODES, silenceMode, type SilenceMode } from '../../../src/lib/silence-saving.ts';
import { api } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';

export function SilenceSaving({ owner }: { owner: boolean }): JSX.Element | null {
  const [mode, setMode] = useState<SilenceMode | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .settings()
      .then(({ settings }) => {
        setMode(settings.silenceMode ?? null);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);

  const choose = (next: SilenceMode): void => {
    const before = mode;
    setMode(next);
    setSaved(false);
    setError(null);
    api
      .setSilenceMode(next)
      .then(() => {
        setSaved(true);
      })
      .catch((err: unknown) => {
        setMode(before);
        setError(errorText(err));
      });
  };

  if (mode === null) return error !== null ? <p class="tm-error">{error}</p> : null;
  return (
    <div class="tm-gap-top" id="silence-saving">
      {owner ? (
        <label class="tm-select">
          <span class="tm-select__label">{t('silence.title')}</span>
          <select
            value={mode}
            onChange={(e) => {
              choose(silenceMode(e.currentTarget.value));
            }}
          >
            {SILENCE_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`silence.${m}`)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>
          <strong>{t('silence.title')}:</strong> {t(`silence.${mode}`)}
        </p>
      )}
      <p class="tm-muted tm-small">
        {t(`silence.${mode}.hint`)}
        {mode === 'off' ? null : ` ${t('silence.close')}`}
      </p>
      <div aria-live="polite">
        {saved ? <p class="tm-status is-ok">{t('consum.saved')}</p> : null}
        {error !== null ? <p class="tm-error">{error}</p> : null}
      </div>
    </div>
  );
}
