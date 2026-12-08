// Unit tests for the database-agnostic TxRegistry lifecycle logic.
// The driver below only records calls. Real database behaviour is covered by the
// three *-api.test.mjs integration suites, which run against the actual databases.
import { describe, it, expect } from 'vitest';
import { TxRegistry } from '../server/shared/tx-registry.mjs';

function recordingDriver({ failCommit = false } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    labels: { begin: 'BEGIN', commit: 'COMMIT', rollback: 'ROLLBACK' },
    begin: async () => { calls.push('begin'); return { handle: ++n }; },
    commit: async () => { calls.push('commit'); if (failCommit) throw new Error('commit refused'); },
    rollback: async () => { calls.push('rollback'); },
    release: async () => { calls.push('release'); },
    snapshot: async () => ({ rows: [] }),
    snapshotKeys: { rows: (r) => r.id },
  };
}

describe('TxRegistry', () => {
  it('limits concurrently open transactions', async () => {
    const reg = new TxRegistry({ name: 't', driver: recordingDriver(), maxActive: 1 });
    await reg.begin();
    await expect(reg.begin()).rejects.toMatchObject({ status: 429, code: 'TOO_MANY_TRANSACTIONS' });
  });

  it('expires transactions older than maxLifetimeMs even while active', async () => {
    const driver = recordingDriver();
    const reg = new TxRegistry({ name: 't', driver, idleTimeoutMs: 60_000, maxLifetimeMs: 1000 });
    const { tx } = await reg.begin();
    await reg.sweep(Date.now() + 1500);
    expect(reg.finished.get(tx.txId).status).toBe('expired');
    expect(driver.calls).toEqual(['begin', 'rollback', 'release']);
  });

  it('reports rolled_back (never committed) when COMMIT itself fails', async () => {
    const driver = recordingDriver({ failCommit: true });
    const reg = new TxRegistry({ name: 't', driver });
    const { tx, token } = await reg.begin();
    const t = reg.authorize(tx.txId, token);
    const err = await reg.commit(t).catch((e) => e);
    expect(err.transaction).toMatchObject({ status: 'rolled_back', autoRolledBack: true });
    expect(t.status).toBe('rolled_back');
    expect(driver.calls).toEqual(['begin', 'commit', 'rollback', 'release']);
  });

  it('runs operations of one transaction one at a time', async () => {
    const reg = new TxRegistry({ name: 't', driver: recordingDriver() });
    const { tx, token } = await reg.begin();
    const t = reg.authorize(tx.txId, token);
    const order = [];
    const op = (name, ms) => reg.run(t, name, async () => {
      order.push(`${name}:start`);
      await new Promise((r) => setTimeout(r, ms));
      order.push(`${name}:end`);
      return { result: name, summary: name };
    });
    await Promise.all([op('a', 30), op('b', 1)]);
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });

  it('compares tokens and never exposes them', async () => {
    const reg = new TxRegistry({ name: 't', driver: recordingDriver() });
    const { tx, token } = await reg.begin();
    expect(() => reg.authorize(tx.txId, token.slice(0, -1) + 'x')).toThrow(expect.objectContaining({ status: 403 }));
    expect(JSON.stringify(reg.view(reg.authorize(tx.txId, token)))).not.toContain(token);
  });
});
