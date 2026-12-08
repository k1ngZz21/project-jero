// Wiring shared by the three dashboards. Each dashboard passes in ITS OWN client,
// so every request still goes only to that dashboard's API.
import { useCallback, useState } from 'react';
import type { HttpClient, Result } from '../api/http';
import { describeError, shortId } from '../lib/format';
import { useActivityLog } from './useActivityLog';
import { useToasts } from './useToasts';
import { useTransaction } from './useTransaction';
import type { TxStatements } from '../components/TxBar';

export function useDashboardKit(client: HttpClient, statements: TxStatements) {
  const toasts = useToasts();
  const log = useActivityLog();
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const tx = useTransaction(client, {
    onEnded: (v) => {
      const n = v.operations?.length ?? v.operationCount;
      if (v.status === 'committed') {
        toasts.push({ kind: 'success', title: 'Transaction committed', message: `${n} change(s) saved by ${statements.commit}.` });
        log.add('success', `${statements.commit} — ${n} change(s) saved`, `tx ${shortId(v.txId)}`);
      } else {
        const title = v.status === 'expired' ? 'Transaction expired' : 'Transaction rolled back';
        toasts.push({ kind: 'error', title, message: v.reason ?? `${n} pending change(s) discarded.` });
        log.add('error', `${statements.rollback} — ${n} change(s) discarded`, v.reason ?? `tx ${shortId(v.txId)}`);
      }
      bump();
    },
  });

  const begin = useCallback(async () => {
    try {
      const v = await tx.begin();
      log.add('tx', `${statements.begin} — transaction opened`, `tx ${shortId(v.txId)}`);
      toasts.push({ kind: 'pending', title: 'Transaction started', message: 'New changes stay pending until you commit or roll back.' });
      bump();
    } catch (err) {
      const d = describeError(err);
      toasts.push({ kind: 'error', title: `Could not start: ${d.title}`, message: d.message, code: d.code });
      log.add('error', 'Start transaction failed', d.message);
    }
  }, [tx, log, toasts, statements, bump]);

  const finish = useCallback(async (kind: 'commit' | 'rollback') => {
    try {
      if (kind === 'commit') await tx.commit();
      else await tx.rollback();
    } catch (err) {
      const d = describeError(err);
      toasts.push({ kind: 'error', title: `${kind === 'commit' ? 'Commit' : 'Rollback'} failed: ${d.title}`, message: d.message, code: d.code });
      log.add('error', `${kind} failed`, d.message);
      bump();
    }
  }, [tx, toasts, log, bump]);

  /**
   * Runs one write against the API and reports the REAL outcome:
   * "saved" (autocommit) or "pending" (inside the transaction), or the database error.
   */
  const runWrite = useCallback(async <T,>(action: string, call: () => Promise<Result<T>>, describe: (data: T) => string) => {
    try {
      const r = await call();
      const text = describe(r.data);
      if (r.meta?.pending) {
        toasts.push({ kind: 'pending', title: `${action} — pending`, message: `${text}. Not saved until you commit.` });
        log.add('tx', `${action} (pending)`, text);
        await tx.refresh();
      } else {
        toasts.push({ kind: 'success', title: `${action} — saved`, message: text });
        log.add('success', `${action} (saved)`, text);
      }
      bump();
      return r.data;
    } catch (err) {
      const rolledBack = await tx.handleError(err);
      const d = describeError(err);
      toasts.push({
        kind: 'error',
        title: rolledBack ? `${d.title} — transaction rolled back` : d.title,
        message: rolledBack ? `${d.message} The whole transaction was rolled back; none of its changes were saved.` : d.message,
        code: d.code,
      });
      log.add('error', `${action} failed${rolledBack ? ' → transaction rolled back' : ''}`, `${d.code ?? ''} ${d.message}`.trim());
      bump();
      throw err;
    }
  }, [tx, toasts, log, bump]);

  /**
   * Failure injection: the API runs a deliberately invalid statement inside the open
   * transaction. The database rejects it and the API rolls the whole transaction back.
   */
  const inject = useCallback(async () => {
    try {
      await client.tx.injectFailure({});
      // The API never answers success for this route; reaching here means nothing failed.
      toasts.push({ kind: 'error', title: 'Injection did not fail', message: 'Unexpected: the database accepted the operation.' });
    } catch (err) {
      const rolledBack = await tx.handleError(err);
      const d = describeError(err);
      toasts.push({
        kind: 'error',
        title: rolledBack ? `Injected failure: ${d.title} — transaction rolled back` : `Injection failed: ${d.title}`,
        message: rolledBack ? `${d.message} The database rejected the operation; none of the transaction's changes were saved.` : d.message,
        code: d.code,
      });
      log.add('error', `Failure injected${rolledBack ? ' → transaction rolled back' : ''}`, `${d.code ?? ''} ${d.message}`.trim());
      bump();
    }
  }, [client, tx, toasts, log, bump]);

  return {
    tx,
    log,
    inject,
    version,
    reload: bump,
    begin,
    commit: () => finish('commit'),
    rollback: () => finish('rollback'),
    runWrite,
  };
}
