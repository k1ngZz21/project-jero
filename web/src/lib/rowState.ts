// Compares what the transaction sees ("inside") with what is committed, row by row,
// so tables can mark pending inserts, pending updates and pending deletes.

export type RowState = 'committed' | 'pending-new' | 'pending-changed' | 'pending-deleted';
export type Marked<T> = T & { _state: RowState };

export function markRows<T>(inside: T[] | undefined, committed: T[] | undefined, key: (row: T) => string): Marked<T>[] {
  const ins = inside ?? [];
  if (!committed) return ins.map((r) => ({ ...r, _state: 'committed' as const }));
  const before = new Map(committed.map((r) => [key(r), r]));
  const seen = new Set<string>();
  const out: Marked<T>[] = ins.map((row) => {
    const k = key(row);
    seen.add(k);
    const old = before.get(k);
    const state: RowState = !old ? 'pending-new' : JSON.stringify(old) !== JSON.stringify(row) ? 'pending-changed' : 'committed';
    return { ...row, _state: state };
  });
  for (const [k, row] of before) if (!seen.has(k)) out.push({ ...row, _state: 'pending-deleted' });
  return out;
}

export const pendingCount = (rows: { _state: RowState }[]) => rows.filter((r) => r._state !== 'committed').length;
