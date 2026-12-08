import { useEffect, useState } from 'react';
import type { Result } from '../api/http';
import { describeError } from '../lib/format';

export type HealthState<T> = { state: 'checking' } | { state: 'up'; info: T } | { state: 'down'; reason: string };

/** Polls one API's /health endpoint. */
export function useHealth<T>(check: () => Promise<Result<T>>, intervalMs = 5000): HealthState<T> {
  const [health, setHealth] = useState<HealthState<T>>({ state: 'checking' });
  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const { data } = await check();
        if (alive) setHealth({ state: 'up', info: data });
      } catch (err) {
        if (alive) setHealth({ state: 'down', reason: describeError(err).message });
      }
    };
    run();
    const t = setInterval(run, intervalMs);
    return () => { alive = false; clearInterval(t); };
  }, [check, intervalMs]);
  return health;
}
