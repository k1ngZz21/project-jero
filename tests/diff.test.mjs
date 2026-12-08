// Unit tests for the before/after snapshot comparison (server/shared/diff.mjs).
import { describe, it, expect } from 'vitest';
import { diffSnapshots } from '../server/shared/diff.mjs';

const keys = { stock: (r) => r.sku, logs: (r) => String(r.id) };

describe('diffSnapshots', () => {
  it('reports added, removed and changed rows per table', () => {
    const before = { stock: [{ sku: 'A', q: 1 }, { sku: 'B', q: 2 }], logs: [] };
    const after = { stock: [{ sku: 'A', q: 5 }, { sku: 'C', q: 3 }], logs: [{ id: 1 }] };
    const d = diffSnapshots(before, after, keys);
    expect(d.stock.added).toEqual([{ sku: 'C', q: 3 }]);
    expect(d.stock.removed).toEqual([{ sku: 'B', q: 2 }]);
    expect(d.stock.changed).toEqual([{ key: 'A', before: { sku: 'A', q: 1 }, after: { sku: 'A', q: 5 } }]);
    expect(d.stock.unchanged).toBe(false);
    expect(d.logs.added).toHaveLength(1);
  });

  it('marks identical snapshots as unchanged (expected after a rollback)', () => {
    const snap = { stock: [{ sku: 'A', q: 1 }], logs: [{ id: 1 }] };
    const d = diffSnapshots(snap, structuredClone(snap), keys);
    expect(d.stock.unchanged && d.logs.unchanged).toBe(true);
  });

  it('treats a missing table as empty and ignores tables without a key', () => {
    const d = diffSnapshots({ other: [1] }, { stock: [{ sku: 'A' }] }, keys);
    expect(d.stock.added).toEqual([{ sku: 'A' }]);
    expect(d).not.toHaveProperty('other');
  });

  it('returns null when a snapshot is missing', () => {
    expect(diffSnapshots(null, {}, keys)).toBeNull();
    expect(diffSnapshots({}, undefined, keys)).toBeNull();
  });
});
