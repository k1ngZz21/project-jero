// Helpers for the Isolation Lens, Before/After view and Transaction Timeline.
// They only compare data the API returned from the database; nothing is invented here.

export type Row = Record<string, unknown>;

export interface SnapshotTable {
  /** Property name in the API's snapshot object, e.g. "inventory". */
  key: string;
  label: string;
  rowKey: (row: Row) => string;
  columns: { key: string; header: string }[];
}

export interface SnapshotScalar { key: string; label: string }

/** Per-database description used by the inspector and failure-injection panels. */
export interface InspectorConfig {
  tables: SnapshotTable[];
  scalars?: SnapshotScalar[];
  isolation: { title: string; points: string[] };
  injection: { title: string; statement: string; explanation: string };
}

export interface TableDiff {
  added: Row[];
  removed: Row[];
  changed: { key: string; before: Row; after: Row }[];
  unchanged: boolean;
}

export type CompareState = 'same' | 'new' | 'changed' | 'gone';
export interface ComparedRow { key: string; state: CompareState; inside?: Row; committed?: Row; fields: string[] }

export const asRows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

export const asObject = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Names of the fields whose values differ between two versions of a row. */
export function changedFields(a: Row, b: Row): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/**
 * Compares what the transaction sees ("inside") with committed data, row by row.
 * Rows only inside are "new", rows only in committed data are "gone" (deleted inside the transaction).
 */
export function compareRows(inside: Row[], committed: Row[], rowKey: (r: Row) => string): ComparedRow[] {
  const c = new Map(committed.map((r) => [rowKey(r), r]));
  const seen = new Set<string>();
  const out: ComparedRow[] = [];
  for (const r of inside) {
    const k = rowKey(r);
    seen.add(k);
    const other = c.get(k);
    if (!other) out.push({ key: k, state: 'new', inside: r, fields: [] });
    else {
      const fields = changedFields(other, r);
      out.push({ key: k, state: fields.length ? 'changed' : 'same', inside: r, committed: other, fields });
    }
  }
  for (const [k, r] of c) if (!seen.has(k)) out.push({ key: k, state: 'gone', committed: r, fields: [] });
  return out;
}

/** Before/After difference for one table: the server's diff if it has one, otherwise computed from the two snapshots. */
export function tableDiff(table: SnapshotTable, before: unknown, after: unknown, serverDiff: unknown): TableDiff | null {
  const fromServer = asObject(serverDiff)?.[table.key] as TableDiff | undefined;
  if (fromServer && Array.isArray(fromServer.added)) return fromServer;
  const b = asObject(before);
  const a = asObject(after);
  if (!b || !a) return null;
  const rows = compareRows(asRows(a[table.key]), asRows(b[table.key]), table.rowKey);
  const added = rows.filter((r) => r.state === 'new').map((r) => r.inside!);
  const removed = rows.filter((r) => r.state === 'gone').map((r) => r.committed!);
  const changed = rows.filter((r) => r.state === 'changed').map((r) => ({ key: r.key, before: r.committed!, after: r.inside! }));
  return { added, removed, changed, unchanged: !added.length && !removed.length && !changed.length };
}

/** "+1.24 s" relative to the start of the transaction. */
export function offset(startIso: string, atIso: string): string {
  const ms = new Date(atIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms)) return '';
  return `+${(Math.max(0, ms) / 1000).toFixed(2)} s`;
}

export const cell = (v: unknown): string => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
