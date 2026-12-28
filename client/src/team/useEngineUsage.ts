import { useEffect, useState } from 'preact/hooks';
import { api } from './api.ts';
import type { EngineUsageView } from './usage.ts';

const READ_EVERY_MS = 60_000;

/** GEMINI-SAVE: the church's engine-minutes, read now and every minute while a screen shows them; null until known. */
export function useEngineUsage(running: boolean): EngineUsageView | null {
  const [usage, setUsage] = useState<EngineUsageView | null>(null);
  useEffect(() => {
    if (!running) return undefined;
    let alive = true;
    const read = (): void => {
      void api
        .engineUsage()
        .then((u) => {
          if (alive) setUsage(u);
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, READ_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [running]);
  return usage;
}
