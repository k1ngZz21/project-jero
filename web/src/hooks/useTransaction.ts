// Transaction state for ONE dashboard, driven entirely by its own API.
// Nothing is simulated here: BEGIN/COMMIT/ROLLBACK are API calls that run on the database,
// and the UI only changes state after the API (and therefore the database) has answered.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, type HttpClient, type TxView } from '../api/http';

export type TxPhase = 'idle' | 'beginning' | 'active' | 'committing' | 'rolling_back';

export interface TxHandlers {
  onEnded?: (view: TxView) => void;
}

export function useTransaction(client: HttpClient, { onEnded }: TxHandlers = {}) {
  const [phase, setPhase] = useState<TxPhase>('idle');
  const [view, setView] = useState<TxView | null>(null);
  const [result, setResult] = useState<TxView | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  const finish = useCallback((final: TxView) => {
    client.setTx(null);
    setView(null);
    setResult(final);
    setPhase('idle');
    onEndedRef.current?.(final);
  }, [client]);

  /** Reads the final state of a transaction the server already ended (auto-rollback, expiry). */
  const finishFromServer = useCallback(async (fallback?: Partial<TxView>) => {
    try {
      finish(await client.tx.get());
    } catch {
      finish({ ...(view ?? {}), ...fallback, status: (fallback?.status as TxView['status']) ?? 'rolled_back' } as TxView);
    }
  }, [client, finish, view]);

  const refresh = useCallback(async () => {
    if (!client.getTx()) return;
    try {
      const v = await client.tx.get();
      if (v.status === 'active') setView(v);
      else finish(v);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 403)) {
        finish({ ...(view as TxView), status: 'rolled_back', reason: 'The server no longer knows this transaction' });
      }
    }
  }, [client, finish, view]);

  const begin = useCallback(async () => {
    setPhase('beginning');
    try {
      const started = await client.tx.begin();
      client.setTx({ id: started.txId, token: started.txToken });
      const { txToken: _omit, ...rest } = started;
      void _omit;
      setView(rest);
      setResult(null);
      setPhase('active');
      return rest;
    } catch (err) {
      setPhase('idle');
      throw err;
    }
  }, [client]);

  const end = useCallback(async (kind: 'commit' | 'rollback') => {
    setPhase(kind === 'commit' ? 'committing' : 'rolling_back');
    try {
      const final = kind === 'commit' ? await client.tx.commit() : await client.tx.rollback();
      finish(final);
      return final;
    } catch (err) {
      if (err instanceof ApiRequestError && (err.transaction || err.code === 'TX_NOT_ACTIVE')) {
        await finishFromServer(err.transaction as Partial<TxView>);
      } else {
        setPhase('active'); // e.g. API unreachable: the transaction is still open on the server
      }
      throw err;
    }
  }, [client, finish, finishFromServer]);

  /** Call with any error from a write: if the server rolled the transaction back, sync the UI. */
  const handleError = useCallback(async (err: unknown) => {
    if (err instanceof ApiRequestError && client.getTx()) {
      if (err.transaction?.autoRolledBack || err.code === 'TX_NOT_ACTIVE') {
        await finishFromServer(err.transaction as Partial<TxView>);
        return true;
      }
    }
    return false;
  }, [client, finishFromServer]);

  // Poll the server while active (detects idle expiry) and tick a countdown every second.
  useEffect(() => {
    if (phase !== 'active') return;
    const poll = setInterval(refresh, 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [phase, refresh]);

  const secondsLeft = view?.idleExpiresAt ? Math.max(0, Math.round((new Date(view.idleExpiresAt).getTime() - now) / 1000)) : null;

  return {
    phase,
    active: phase === 'active' || phase === 'committing' || phase === 'rolling_back',
    view,
    result,
    secondsLeft,
    begin,
    commit: () => end('commit'),
    rollback: () => end('rollback'),
    refresh,
    handleError,
    clearResult: () => setResult(null),
  };
}

export type TransactionController = ReturnType<typeof useTransaction>;
