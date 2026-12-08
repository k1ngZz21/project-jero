import type { HealthState } from '../hooks/useHealth';

/** Connection indicator for one database, based on its API's /health endpoint. */
export function StatusPill<T>({ health, describe }: { health: HealthState<T>; describe: (info: T) => string }) {
  if (health.state === 'checking') {
    return <span className="status"><span className="dot checking" />Checking connection…</span>;
  }
  if (health.state === 'down') {
    return (
      <span className="status" title={health.reason}>
        <span className="dot down" />Disconnected <span className="meta">— {health.reason}</span>
      </span>
    );
  }
  return <span className="status"><span className="dot up" />Connected <span className="meta">· {describe(health.info)}</span></span>;
}
