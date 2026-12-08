import type { TransactionController } from '../hooks/useTransaction';
import { fmtTime, shortId } from '../lib/format';
import type { TxOperation } from '../api/http';

const STATUS_TEXT: Record<string, string> = {
  committed: 'Committed — changes are saved',
  rolled_back: 'Rolled back — no changes were saved',
  expired: 'Expired — rolled back automatically',
};

function OpList({ ops }: { ops: TxOperation[] }) {
  if (!ops.length) return <div className="empty">No changes in this transaction.</div>;
  return (
    <ul className="ops">
      {ops.map((op, i) => (
        <li key={i} className={op.status}>
          <span className={`op-mark ${op.status}`} aria-hidden="true" />
          <span className="op-text">{op.summary}</span>
          <span className="op-sub">
            {fmtTime(op.at)} · {op.operation} · <span className={`badge ${op.status === 'pending' ? 'pending' : op.status}`}>{op.status.replace('_', ' ')}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Pending operations of the open transaction, or the outcome of the last one. */
export function TxPanel({ tx }: { tx: TransactionController }) {
  if (tx.active && tx.view) {
    return (
      <section className="panel" aria-label="Pending operations">
        <div className="panel-head">
          <h2>Pending operations</h2>
          <span className="hint">tx {shortId(tx.view.txId)}</span>
        </div>
        <OpList ops={tx.view.operations ?? []} />
      </section>
    );
  }
  if (tx.result) {
    const r = tx.result;
    return (
      <section className="panel" aria-label="Last transaction">
        <div className="panel-head">
          <h2>Last transaction</h2>
          <button type="button" className="btn ghost small" onClick={tx.clearResult}>Dismiss</button>
        </div>
        <div className={`result ${r.status}`}>
          <h3><span className={`badge ${r.status}`}>{r.status.replace('_', ' ').toUpperCase()}</span> {STATUS_TEXT[r.status] ?? r.status}</h3>
          {r.reason && <p>{r.reason}</p>}
        </div>
        <OpList ops={r.operations ?? []} />
      </section>
    );
  }
  return (
    <section className="panel" aria-label="Pending operations">
      <div className="panel-head"><h2>Pending operations</h2></div>
      <div className="empty">No transaction open. Changes are saved immediately.</div>
    </section>
  );
}
