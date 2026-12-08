import type { ReactNode } from 'react';
import type { AuditEntry } from '../api/http';
import { fmtDateTime, fmtNum, shortId } from '../lib/format';

export interface Tile { label: string; value: number | string; committedValue?: number | string; note?: string }

/** Overview numbers. When a transaction changes a number, the committed value is shown next to it. */
export function StatTiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="tiles">
      {tiles.map((t) => {
        const differs = t.committedValue !== undefined && t.committedValue !== t.value;
        return (
          <div className="tile" key={t.label}>
            <div className="label">{t.label}</div>
            <div className={`value${differs ? ' pending' : ''}`}>{typeof t.value === 'number' ? fmtNum(t.value) : t.value}</div>
            <div className="note">
              {differs
                ? <>pending · committed: {typeof t.committedValue === 'number' ? fmtNum(t.committedValue) : t.committedValue}</>
                : t.note ?? ' '}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Tabs<K extends string>({ tabs, current, onChange }: {
  tabs: { key: K; label: string; count?: number }[];
  current: K;
  onChange: (k: K) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" className="tab" aria-selected={t.key === current} onClick={() => onChange(t.key)}>
          {t.label}{t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Toolbar({ hint, children }: { hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="toolbar">
      <span className="hint">{hint}</span>
      <div style={{ display: 'flex', gap: 8 }}>{children}</div>
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Row colour legend">
      <span><i className="swatch" /> Committed</span>
      <span><i className="swatch pending" /> Pending in your transaction</span>
      <span><i className="swatch deleted" /> Pending delete</span>
    </div>
  );
}

/** Rows of the API's own audit_log table/collection (persisted in that database). */
export function AuditTable({ rows, error }: { rows: AuditEntry[] | null; error: string | null }) {
  if (error) return <div className="empty">Could not load the audit trail: {error}</div>;
  if (!rows) return <div className="empty">Loading…</div>;
  if (!rows.length) return <div className="empty">No audit entries yet.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Event</th><th>Outcome</th><th>Transaction</th><th>Detail</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const d = (r.detail ?? {}) as { summary?: string; reason?: string; error?: string; statement?: string; message?: string };
            return (
              <tr key={String(r._id ?? r.id)}>
                <td className="mono">{fmtDateTime(r.createdAt)}</td>
                <td>{r.event}</td>
                <td><span className={`badge ${r.outcome === 'ok' ? 'neutral' : r.outcome}`}>{r.outcome.replace('_', ' ')}</span></td>
                <td className="mono">{r.txId ? shortId(r.txId) : '—'}</td>
                <td>{d.statement && <code>{d.statement}</code>} {d.summary ?? d.error ?? d.reason ?? d.message ?? ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
