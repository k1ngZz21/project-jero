import { describe, expect, it } from 'vitest';
import { changedFields, compareRows, offset, tableDiff, type SnapshotTable } from '../lib/snapshot';

const key = (r: Record<string, unknown>) => String(r.id);

describe('compareRows (Isolation Lens)', () => {
  it('classifies rows as same, changed, new and gone', () => {
    const committed = [{ id: 1, q: 10 }, { id: 2, q: 5 }, { id: 3, q: 1 }];
    const inside = [{ id: 1, q: 10 }, { id: 2, q: 4 }, { id: 4, q: 9 }];
    const rows = compareRows(inside, committed, key);
    expect(rows.map((r) => [r.key, r.state])).toEqual([['1', 'same'], ['2', 'changed'], ['4', 'new'], ['3', 'gone']]);
    expect(rows[1].fields).toEqual(['q']);
  });
});

describe('changedFields', () => {
  it('lists only the fields whose values differ', () => {
    expect(changedFields({ a: 1, b: 'x', c: null }, { a: 1, b: 'y', d: 2 })).toEqual(['b', 'c', 'd']);
  });
});

describe('tableDiff (Before / After)', () => {
  const table: SnapshotTable = { key: 'rows', label: 'Rows', rowKey: key, columns: [] };

  it('uses the diff computed by the API when it has one', () => {
    const server = { rows: { added: [{ id: 9 }], removed: [], changed: [], unchanged: false } };
    expect(tableDiff(table, {}, {}, server)?.added).toEqual([{ id: 9 }]);
  });

  it('computes the diff from the two snapshots otherwise', () => {
    const d = tableDiff(table, { rows: [{ id: 1, q: 1 }] }, { rows: [{ id: 1, q: 2 }, { id: 2, q: 0 }] }, null)!;
    expect(d.added).toEqual([{ id: 2, q: 0 }]);
    expect(d.changed).toEqual([{ key: '1', before: { id: 1, q: 1 }, after: { id: 1, q: 2 } }]);
    expect(d.unchanged).toBe(false);
  });

  it('reports identical snapshots as unchanged (what a rollback should produce)', () => {
    const snap = { rows: [{ id: 1, q: 1 }] };
    expect(tableDiff(table, snap, structuredClone(snap), null)?.unchanged).toBe(true);
  });

  it('returns null when a snapshot is missing', () => {
    expect(tableDiff(table, null, { rows: [] }, null)).toBeNull();
  });
});

describe('offset (Timeline)', () => {
  it('formats time since BEGIN', () => {
    expect(offset('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:01.250Z')).toBe('+1.25 s');
  });
});
