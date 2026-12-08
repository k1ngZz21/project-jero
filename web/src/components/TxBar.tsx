import type { TransactionController } from '../hooks/useTransaction';
import { shortId } from '../lib/format';

export interface TxStatements { begin: string; commit: string; rollback: string }

interface Props {
  tx: TransactionController;
  statements: TxStatements;
  disabled?: boolean;
  onBegin: () => void;
  onCommit: () => void;
  onRollback: () => void;
}

/** Sticky bar with the transaction controls: START, COMMIT and ROLLBACK/ABORT. */
export function TxBar({ tx, statements, disabled, onBegin, onCommit, onRollback }: Props) {
  const pending = tx.view?.operationCount ?? 0;
  const busy = tx.phase === 'beginning' || tx.phase === 'committing' || tx.phase === 'rolling_back';

  if (!tx.active) {
    return (
      <section className="txbar" aria-label="Transaction controls">
        <div className="tx-state">
          <span className="tx-title"><span className="badge neutral">AUTOCOMMIT</span> No transaction open</span>
          <span className="tx-sub">Each change is saved immediately. Start a transaction to group changes and decide later whether to keep them.</span>
        </div>
        <div className="tx-actions">
          <button type="button" className="btn primary" disabled={disabled || busy} onClick={onBegin}>
            {tx.phase === 'beginning' ? 'Starting…' : 'Start transaction'}
          </button>
        </div>
      </section>
    );
  }

  const low = tx.secondsLeft !== null && tx.secondsLeft <= 10;
  return (
    <section className="txbar active" aria-label="Transaction controls" aria-live="polite">
      <div className="tx-state">
        <span className="tx-title">
          <span className="badge pending">TRANSACTION ACTIVE</span>
          <code title={tx.view?.txId}>{tx.view ? shortId(tx.view.txId) : ''}</code>
          <span>· {pending} pending {pending === 1 ? 'change' : 'changes'}</span>
        </span>
        <span className="tx-sub">
          Changes are visible only inside this transaction until you commit.
          {tx.secondsLeft !== null && (
            <> Auto-rollback if idle: <span className={`countdown${low ? ' low' : ''}`}>{tx.secondsLeft}s</span></>
          )}
        </span>
      </div>
      <div className="tx-actions">
        <button type="button" className="btn commit" disabled={busy} onClick={onCommit} title={statements.commit}>
          {tx.phase === 'committing' ? 'Committing…' : 'Commit'}
        </button>
        <button type="button" className="btn solid-danger" disabled={busy} onClick={onRollback} title={statements.rollback}>
          {tx.phase === 'rolling_back' ? 'Rolling back…' : 'Rollback'}
        </button>
      </div>
    </section>
  );
}
