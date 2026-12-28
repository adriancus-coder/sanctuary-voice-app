/**
 * GEMINI-SAVE: Google refused because its prepaid credit ran out. The server
 * tries nothing more until somebody presses "Repornește" here, so this says what
 * to do, in order: top up, then restart. Shown on the Live screen and in the
 * worship app's translation panel, to the Owner and the Operator alike.
 */
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Banner, Button } from '../ui/index.ts';
import { api, type ServiceSnapshot } from './api.ts';
import { CARD_IDS } from './status-alerts.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';

const AI_STUDIO_BILLING = 'https://aistudio.google.com/billing';

export function CreditsNotice({ service, onState }: { service: ServiceSnapshot; onState: (service: ServiceSnapshot) => void }): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (service.halted !== true) return null;
  const restart = (): void => {
    setBusy(true);
    setProblem(null);
    void api
      .restartEngine()
      .then((r) => {
        if (!r.ok) setProblem(t('credits.still'));
        onState(r.state);
      })
      .catch((err: unknown) => {
        setProblem(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div class="tm-newcomers" id={CARD_IDS.credits}>
      <Banner tone="problem" icon="alert" title={t('credits.title')} role="alert">
        <p>{t('credits.text')}</p>
        <div class="tm-row tm-gap-top">
          <Button icon="refresh" onClick={restart} disabled={busy}>
            {t('credits.restart')}
          </Button>
          <a class="tm-link" href={AI_STUDIO_BILLING} target="_blank" rel="noopener">
            {t('credits.open')}
          </a>
        </div>
        {problem !== null ? <p class="tm-gap-top">{problem}</p> : null}
      </Banner>
    </div>
  );
}
