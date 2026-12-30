/**
 * NEXT-PROGRAM: when the church's next program is, from its worship app. Nothing
 * is shown when the worship app sends none. The name is shown as the church wrote
 * it; the day and the label are in the listener's language.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { programWhen, upcomingPrograms, type Program, type ProgramWhen } from '../../../src/lib/program.ts';
import { Icon } from '../ui/index.ts';
import { bundle, t } from './i18n.ts';
import * as S from './state.ts';

/** The next program and when it is; looked at again every minute, so a page left open moves on by itself. */
function useNextProgram(): { program: Program; when: ProgramWhen } | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const program = upcomingPrograms(S.church.value?.programs ?? [], now)[0];
  if (program === undefined) return null;
  return { program, when: programWhen(program, bundle.value?.lang ?? 'en', now) };
}

export function NextProgram(): JSX.Element | null {
  const next = useNextProgram();
  if (next === null) return null;
  const { program, when } = next;
  return (
    <section class="lv-program" aria-labelledby="lv-program-label">
      <span class="lv-tileicon" aria-hidden="true">
        <Icon name="calendar" size={22} />
      </span>
      <div class="lv-program__words">
        <h2 class="lv-note" id="lv-program-label">
          {t('program.next')}
        </h2>
        <p class="lv-program__when">
          {when.near !== null ? `${when.near} · ` : ''}
          {when.day}
          {program.time !== null ? (
            <>
              {', '}
              <bdi>{program.time}</bdi>
            </>
          ) : null}
        </p>
        <p class="lv-program__name" dir="auto">
          {program.name}
        </p>
      </div>
    </section>
  );
}
