// Compares two snapshots ({ tableName: rows[] }) and reports what changed.
// Database-agnostic: each API passes a key function per table.

export function diffSnapshots(before, after, keys) {
  if (!before || !after) return null;
  const result = {};
  for (const [table, keyFn] of Object.entries(keys)) {
    const b = new Map((before[table] ?? []).map((r) => [keyFn(r), r]));
    const a = new Map((after[table] ?? []).map((r) => [keyFn(r), r]));
    const added = [];
    const removed = [];
    const changed = [];
    for (const [k, row] of a) {
      if (!b.has(k)) added.push(row);
      else if (JSON.stringify(b.get(k)) !== JSON.stringify(row)) changed.push({ key: k, before: b.get(k), after: row });
    }
    for (const [k, row] of b) if (!a.has(k)) removed.push(row);
    result[table] = { added, removed, changed, unchanged: added.length + removed.length + changed.length === 0 };
  }
  return result;
}
