import { useEffect, useState } from 'react';
import type { AuditEntry, Result } from '../api/http';
import { describeError } from '../lib/format';

/** Loads an API's persisted audit trail; reloads whenever `version` changes. */
export function useAudit(load: () => Promise<Result<AuditEntry[]>>, version: number) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load().then((r) => { if (alive) { setRows(r.data); setError(null); } })
      .catch((err) => { if (alive) setError(describeError(err).message); });
    return () => { alive = false; };
  }, [load, version]);
  return { rows, error };
}
