import type { LogEntry } from '../hooks/useActivityLog';
import { fmtTime } from '../lib/format';

/** This session's actions on one dashboard, newest first. */
export function ActivityLog({ entries }: { entries: LogEntry[] }) {
  return (
    <section className="panel" aria-label="Activity log">
      <div className="panel-head">
        <h2>Activity log</h2>
        <span className="hint">this browser session</span>
      </div>
      {entries.length === 0 ? (
        <div className="empty">Nothing yet. Actions and their results appear here.</div>
      ) : (
        <ul className="log">
          {entries.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at.toISOString()}>{fmtTime(e.at)}</time>
              <span>
                <span className={`k-${e.kind}`}>{e.text}</span>
                {e.detail && <span className="log-detail">{e.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
