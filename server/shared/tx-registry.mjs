// Interactive-transaction registry used by each API (one registry per API process).
//
// It contains NO database code. Each API passes a `driver` object that knows how to
// BEGIN / COMMIT / ROLLBACK / release on ITS OWN database:
//
//   driver = {
//     labels:   { begin, commit, rollback }      // SQL/command names shown in the timeline
//     begin():  Promise<handle>                  // dedicated connection/session with an open transaction
//     commit(handle), rollback(handle)           // must resolve only after the database confirms
//     release(handle, { broken })                // return/close the connection or session
//     snapshot(): Promise<object>                // committed state, read OUTSIDE the transaction
//     snapshotKeys: { table: row => key }        // for before/after diffs
//   }
//
// Lifecycle guarantees:
//   * each transaction owns one dedicated connection/session (never shared)
//   * every request must present the transaction's secret token (ownership check)
//   * operations on one transaction run one at a time (per-transaction lock)
//   * any failed operation rolls the WHOLE transaction back (all-or-nothing)
//   * idle (and, if configured, too-old) transactions are rolled back by a sweeper
//   * shutdown() rolls back every open transaction
import crypto from 'node:crypto';
import { ApiError } from './http.mjs';
import { diffSnapshots } from './diff.mjs';

const hash = (token) => crypto.createHash('sha256').update(token).digest();

export class TxRegistry {
  constructor({ name, driver, idleTimeoutMs = 45000, maxLifetimeMs = Infinity, maxActive = 20, historySize = 50, onFinalized }) {
    this.name = name;
    this.driver = driver;
    this.idleTimeoutMs = idleTimeoutMs;
    this.maxLifetimeMs = maxLifetimeMs;
    this.maxActive = maxActive;
    this.historySize = historySize;
    this.onFinalized = onFinalized ?? (async () => {});
    this.active = new Map();
    this.finished = new Map(); // most recent finished transactions, for the UI timeline
    this.timer = null;
  }

  start(intervalMs = 1000) {
    this.timer = setInterval(() => this.sweep().catch((e) => console.error(`[${this.name}] sweep failed`, e)), intervalMs);
    this.timer.unref();
    return this;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  // ---------- lifecycle ----------

  async begin() {
    if (this.active.size >= this.maxActive) {
      throw new ApiError(429, 'TOO_MANY_TRANSACTIONS', `At most ${this.maxActive} transactions may be open at once`);
    }
    const before = await this.driver.snapshot();
    const handle = await this.driver.begin(); // throws (e.g. write lock busy) before anything is registered
    const now = Date.now();
    const token = crypto.randomBytes(24).toString('base64url');
    const tx = {
      id: crypto.randomUUID(),
      tokenHash: hash(token),
      handle,
      status: 'active',
      startedAt: now,
      lastActivityAt: now,
      endedAt: null,
      reason: null,
      timeline: [{ at: new Date(now).toISOString(), type: 'BEGIN', statement: this.driver.labels.begin, status: 'ok' }],
      operations: [],
      before,
      after: null,
      diff: null,
      lock: Promise.resolve(),
    };
    this.active.set(tx.id, tx);
    return { tx: this.view(tx), token };
  }

  /** Finds a transaction and checks the caller owns it. Finished transactions stay viewable for a while. */
  authorize(id, token) {
    const tx = this.active.get(id) ?? this.finished.get(id);
    if (!tx) throw new ApiError(404, 'TX_NOT_FOUND', 'Transaction not found (it may have expired or never existed)');
    const given = hash(String(token ?? ''));
    if (!crypto.timingSafeEqual(given, tx.tokenHash)) {
      throw new ApiError(403, 'TX_FORBIDDEN', 'This transaction belongs to another client (token mismatch)');
    }
    return tx;
  }

  /** Runs one database operation inside the transaction, on its dedicated connection. */
  async run(tx, operation, fn) {
    return this.#locked(tx, async () => {
      this.#assertActive(tx);
      tx.lastActivityAt = Date.now();
      const at = new Date().toISOString();
      try {
        const { result, summary } = await fn(tx.handle);
        tx.operations.push({ at, operation, summary, status: 'pending' });
        tx.timeline.push({ at, type: 'OPERATION', operation, summary, status: 'pending' });
        return result;
      } catch (err) {
        tx.timeline.push({ at, type: 'OPERATION', operation, status: 'failed', error: err.message });
        const reason = `Operation "${operation}" failed: ${err.message}`;
        await this.#end(tx, 'rolled_back', reason);
        err.transaction = { txId: tx.id, status: 'rolled_back', autoRolledBack: true, reason, before: tx.before, after: tx.after, diff: tx.diff };
        throw err;
      }
    });
  }

  /** Read-only access to the transaction's connection (e.g. "inside" view). Not recorded as an operation. */
  async inspect(tx, fn) {
    return this.#locked(tx, async () => {
      this.#assertActive(tx);
      tx.lastActivityAt = Date.now();
      return fn(tx.handle);
    });
  }

  async commit(tx) {
    return this.#locked(tx, async () => {
      this.#assertActive(tx);
      try {
        await this.driver.commit(tx.handle); // resolves only after the database confirms
      } catch (err) {
        const reason = `COMMIT failed: ${err.message}`;
        await this.#end(tx, 'rolled_back', reason);
        err.transaction = { txId: tx.id, status: 'rolled_back', autoRolledBack: true, reason };
        throw err;
      }
      await this.#end(tx, 'committed', 'Committed by user');
      return this.view(tx);
    });
  }

  async rollback(tx, reason = 'Rolled back by user') {
    return this.#locked(tx, async () => {
      this.#assertActive(tx);
      await this.#end(tx, 'rolled_back', reason);
      return this.view(tx);
    });
  }

  /** Rolls back transactions that are idle too long (or older than maxLifetimeMs). */
  async sweep(now = Date.now()) {
    for (const tx of [...this.active.values()]) {
      const idle = now - tx.lastActivityAt > this.idleTimeoutMs;
      const tooOld = now - tx.startedAt > this.maxLifetimeMs;
      if (!idle && !tooOld) continue;
      const reason = idle
        ? `Idle for more than ${Math.round(this.idleTimeoutMs / 1000)} s — rolled back automatically`
        : `Older than ${Math.round(this.maxLifetimeMs / 1000)} s — rolled back automatically`;
      await this.#locked(tx, async () => {
        if (tx.status === 'active') await this.#end(tx, 'expired', reason);
      });
    }
  }

  /** Graceful shutdown: roll back everything still open. */
  async shutdown() {
    this.stop();
    for (const tx of [...this.active.values()]) {
      await this.#locked(tx, async () => {
        if (tx.status === 'active') await this.#end(tx, 'rolled_back', 'Server shutting down — rolled back');
      });
    }
  }

  list() {
    return {
      active: [...this.active.values()].map((t) => this.view(t, { brief: true })),
      recent: [...this.finished.values()].reverse().map((t) => this.view(t, { brief: true })),
    };
  }

  /** Public view of a transaction. Never includes the token or the handle. */
  view(tx, { brief = false } = {}) {
    const base = {
      txId: tx.id,
      status: tx.status,
      startedAt: new Date(tx.startedAt).toISOString(),
      lastActivityAt: new Date(tx.lastActivityAt).toISOString(),
      endedAt: tx.endedAt ? new Date(tx.endedAt).toISOString() : null,
      idleExpiresAt: tx.status === 'active' ? new Date(Math.min(tx.lastActivityAt + this.idleTimeoutMs, tx.startedAt + this.maxLifetimeMs)).toISOString() : null,
      reason: tx.reason,
      operationCount: tx.operations.length,
    };
    if (brief) return base;
    return { ...base, operations: tx.operations, timeline: tx.timeline, before: tx.before, after: tx.after, diff: tx.diff };
  }

  // ---------- internals ----------

  #assertActive(tx) {
    if (tx.status !== 'active') {
      throw new ApiError(409, 'TX_NOT_ACTIVE', `Transaction is already ${tx.status.replace('_', ' ')}${tx.reason ? `: ${tx.reason}` : ''}`);
    }
  }

  #locked(tx, fn) {
    const next = tx.lock.then(fn, fn);
    tx.lock = next.catch(() => {});
    return next;
  }

  async #end(tx, outcome, reason) {
    let broken = false;
    if (outcome !== 'committed') {
      try {
        await this.driver.rollback(tx.handle);
      } catch (err) {
        // The connection is unusable; releasing it as "broken" destroys/closes it,
        // and the database server discards the uncommitted transaction.
        broken = true;
        reason = `${reason} (rollback via connection close: ${err.message})`;
      }
    }
    try {
      await this.driver.release(tx.handle, { broken });
    } catch (err) {
      console.error(`[${this.name}] release failed`, err);
    }
    tx.handle = null;
    tx.status = outcome;
    tx.reason = reason;
    tx.endedAt = Date.now();
    const finalStatus = outcome === 'committed' ? 'committed' : 'rolled_back';
    for (const op of tx.operations) op.status = finalStatus;
    tx.timeline.push({
      at: new Date(tx.endedAt).toISOString(),
      type: outcome === 'committed' ? 'COMMIT' : outcome === 'expired' ? 'EXPIRED' : 'ROLLBACK',
      statement: outcome === 'committed' ? this.driver.labels.commit : this.driver.labels.rollback,
      status: 'ok',
      reason,
    });
    try {
      tx.after = await this.driver.snapshot();
      tx.diff = diffSnapshots(tx.before, tx.after, this.driver.snapshotKeys);
    } catch (err) {
      tx.after = null;
      tx.diff = null;
    }
    this.active.delete(tx.id);
    this.finished.set(tx.id, tx);
    while (this.finished.size > this.historySize) this.finished.delete(this.finished.keys().next().value);
    try {
      await this.onFinalized(this.view(tx));
    } catch (err) {
      console.error(`[${this.name}] audit persistence failed`, err.message);
    }
  }
}
