import { useState } from 'react';
import type { TransactionController } from '../hooks/useTransaction';
import type { InspectorConfig } from '../lib/snapshot';

/**
 * Sends a real, invalid operation into the open transaction. The database rejects it,
 * and the API rolls back the whole transaction. Nothing is simulated in the browser.
 */
export function FailureInjection({ tx, injection, onInject }: {
  tx: TransactionController;
  injection: InspectorConfig['injection'];
  onInject: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel" aria-label="Failure injection">
      <div className="panel-head"><h2>Failure injection</h2><span className="badge rolled_back">ROLLBACK DEMO</span></div>
      <div className="panel-body inject">
        <h3>{injection.title}</h3>
        <p>{injection.explanation}</p>
        <code className="inject-stmt">{injection.statement}</code>
        <button type="button" className="btn solid-danger" disabled={!tx.active || busy || tx.phase !== 'active'}
          onClick={async () => { setBusy(true); try { await onInject(); } finally { setBusy(false); } }}>
          {busy ? 'Injecting…' : 'Inject failure'}
        </button>
        {!tx.active && <span className="hint">Start a transaction (and make a change) first, so you can watch it all roll back.</span>}
      </div>
    </section>
  );
}
