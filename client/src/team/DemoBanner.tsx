/**
 * DEMO-CHURCH: a thin notice on every team page of a demo church: "Demo până la
 * <data>", and, when the demo has a daily limit of live translation, today's
 * minutes used / the limit (read every 30 s), or that the limit was reached.
 * Nothing for a normal church.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Banner } from '../ui/index.ts';
import { formatDemoDay } from '../../../src/lib/demo.ts';
import { api, type Account, type DemoStatus } from './api.ts';
import { t, teamLang } from './i18n.ts';

const POLL_MS = 30_000;

export function DemoBanner({ account }: { account: Account }): JSX.Element | null {
  const until = account.church?.demoUntil ?? null;
  const limited = (account.church?.liveMinutesPerDay ?? null) !== null;
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  useEffect(() => {
    if (until === null || !limited) return undefined;
    let alive = true;
    const load = (): void => {
      void api
        .state()
        .then((answer) => {
          if (alive) setDemo(answer.demo ?? null);
        })
        .catch(() => undefined);
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [until, limited]);
  if (until === null) return null;
  const limit = demo?.limitMinutes ?? account.church?.liveMinutesPerDay ?? null;
  return (
    <div class="tm-demo">
      <Banner tone={demo?.limitReached === true ? 'warning' : 'neutral'} icon="info" title={t('demo.banner', { date: formatDemoDay(teamLang.value, until) })} role={demo?.limitReached === true ? 'alert' : 'status'}>
        {limit !== null && demo !== null ? (
          <p>{demo.limitReached ? t('demo.limitReached', { n: limit }) : t('demo.usage', { used: Math.min(demo.usedMinutes, limit), limit })}</p>
        ) : null}
      </Banner>
    </div>
  );
}
