import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError } from '../lib/format';

type View = 'tx' | 'committed';

/**
 * Loads a dashboard's data. While a transaction is open it loads it twice:
 *   - "inside":    through the transaction (includes pending changes)
 *   - "committed": without the transaction (what every other client sees)
 * Outside a transaction both are the same committed data.
 */
export function useDualData<T>(loader: (view: View) => Promise<T>, txActive: boolean) {
  const [inside, setInside] = useState<T | null>(null);
  const [committed, setCommitted] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      if (txActive) {
        const [a, b] = await Promise.all([loader('tx'), loader('committed')]);
        if (mine !== seq.current) return;
        setInside(a);
        setCommitted(b);
      } else {
        const c = await loader('committed');
        if (mine !== seq.current) return;
        setInside(c);
        setCommitted(c);
      }
      setError(null);
    } catch (err) {
      if (mine === seq.current) setError(describeError(err).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [loader, txActive]);

  useEffect(() => { reload(); }, [reload]);

  return { inside, committed: txActive ? committed : null, error, loading, reload };
}
