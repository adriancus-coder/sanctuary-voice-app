/**
 * GEMINI-SAVE: "Consum" in Setări: the engine-minutes of the live translation
 * today and this month, what they cost by the owner's own price per minute (no
 * price, no estimate), and the monthly minutes to be warned about.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, type Account } from './api.ts';
import { SilenceSaving } from './SilenceSaving.tsx';
import { errorText } from './TeamApp.tsx';
import { languageInTeamLang, t, teamLang } from './i18n.ts';
import { parseAmount, usageText, type EngineUsageView } from './usage.ts';

/** A saved number as this language writes it, without grouping: it goes back into a field. */
const plain = (n: number | null): string => (n === null ? '' : new Intl.NumberFormat(teamLang.value, { maximumFractionDigits: 6, useGrouping: false }).format(n));

export function UsageCard({ account }: { account: Account }): JSX.Element {
  const owner = account.role === 'owner';
  const [view, setView] = useState<EngineUsageView | null>(null);
  const [price, setPrice] = useState('');
  const [limit, setLimit] = useState('');
  const [wrong, setWrong] = useState<{ price: boolean; limit: boolean }>({ price: false, limit: false });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .engineUsage()
      .then((v) => {
        setView(v);
        setPrice(plain(v.pricePerMinute));
        setLimit(plain(v.warning?.minutes ?? null));
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);

  const save = (): void => {
    const engineMinutePrice = parseAmount(price);
    const engineMinutesWarning = parseAmount(limit, true);
    setWrong({ price: engineMinutePrice === undefined, limit: engineMinutesWarning === undefined });
    if (engineMinutePrice === undefined || engineMinutesWarning === undefined) return;
    setError(null);
    void api
      .setEngineUsage({ engineMinutePrice, engineMinutesWarning })
      .then(() => api.engineUsage())
      .then((v) => {
        setView(v);
        setSaved(true);
        setTimeout(() => {
          setSaved(false);
        }, 2500);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };

  return (
    <Card title={t('consum.title')} icon="signal" id="usage">
      <p class="tm-muted">{t('consum.note')}</p>
      {view === null ? (
        error === null ? <p class="tm-muted">{t('app.loading')}</p> : null
      ) : (
        <>
          <p class="tm-gap-top">
            <strong>{t('consum.today')}:</strong> {usageText(view.today, teamLang.value)}
          </p>
          <p>
            <strong>{t('consum.month')}:</strong> {usageText(view.month, teamLang.value)}
          </p>
          {view.languages.length > 0 ? (
            <ul class="tm-muted tm-small">
              {view.languages.map((l) => (
                <li key={l.language}>{t('consum.language', { language: languageInTeamLang(l.language), today: l.today, month: l.month })}</li>
              ))}
            </ul>
          ) : null}
          {view.warning?.reached === true ? <p class="tm-warning tm-gap-top">{t('bar.usage', { percent: view.warning.percent, limit: view.warning.minutes })}</p> : null}
          <SilenceSaving owner={owner} />
          {owner ? (
            <form
              class="tm-gap-top"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <TextField
                label={t('consum.price')}
                hint={t('consum.priceHint')}
                {...(wrong.price ? { error: t('consum.wrong') } : {})}
                inputMode="decimal"
                value={price}
                onInput={(e) => {
                  setPrice(e.currentTarget.value);
                }}
              />
              <TextField
                class="tm-gap-top"
                label={t('consum.limit')}
                hint={t('consum.limitHint')}
                {...(wrong.limit ? { error: t('consum.wrongWhole') } : {})}
                inputMode="numeric"
                value={limit}
                onInput={(e) => {
                  setLimit(e.currentTarget.value);
                }}
              />
              <div class="tm-gap-top">
                <Button variant="secondary" type="submit">
                  {t('limit.save')}
                </Button>
              </div>
            </form>
          ) : (
            <p class="tm-muted tm-gap-top">{t('settings.ownerOnly')}</p>
          )}
        </>
      )}
      <div aria-live="polite">
        {saved ? <p class="tm-status is-ok">{t('consum.saved')}</p> : null}
        {error !== null ? <p class="tm-error">{error}</p> : null}
      </div>
    </Card>
  );
}
