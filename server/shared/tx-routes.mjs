// Database-agnostic wiring for transaction-aware routes.
// Each API passes its OWN database functions; nothing here touches a database.
import { ApiError, send, txHeaders } from './http.mjs';

/**
 * Builds `write` and `read` helpers for an API.
 *
 *  write(req, operation, fn):
 *    - with X-Tx-Id / X-Tx-Token headers: runs fn on the transaction's dedicated
 *      connection; the change stays PENDING until COMMIT
 *    - without headers: runs fn inside its own short transaction (autocommit(fn))
 *      and records an audit entry immediately
 *    fn(handle) must return { result, summary }.
 *
 *  read(req, fn):
 *    - with headers: reads through the transaction (sees its pending changes)
 *    - without: fn(null) reads committed data
 */
export function createTxAware({ registry, autocommit, auditDirect }) {
  async function write(req, operation, fn) {
    const h = txHeaders(req);
    if (h) {
      const tx = registry.authorize(h.id, h.token);
      const result = await registry.run(tx, operation, fn);
      return { result, meta: { txId: tx.id, pending: true, committed: false } };
    }
    let outcome;
    try {
      outcome = await autocommit(fn);
    } catch (err) {
      await safeAudit(auditDirect, operation, 'error', { error: err.message });
      throw err;
    }
    await safeAudit(auditDirect, operation, 'ok', { summary: outcome.summary });
    return { result: outcome.result, meta: { pending: false, committed: true } };
  }

  async function read(req, fn) {
    const h = txHeaders(req);
    if (h) {
      const tx = registry.authorize(h.id, h.token);
      return { result: await registry.inspect(tx, fn), meta: { txId: tx.id, view: 'inside-transaction' } };
    }
    return { result: await fn(null), meta: { view: 'committed' } };
  }

  return { write, read };
}

async function safeAudit(auditDirect, operation, outcome, detail) {
  try {
    await auditDirect(operation, outcome, detail);
  } catch (err) {
    console.error(`[audit] could not record "${operation}":`, err.message);
  }
}

/**
 * Mounts the standard transaction endpoints on `router`:
 *   GET  /tx                         active + recent transactions (no secrets)
 *   POST /tx/begin                   -> { txId, txToken, ... }
 *   GET  /tx/:txId                   full state: timeline, operations, snapshots
 *   GET  /tx/:txId/lens              Isolation Lens: inside view vs committed view
 *   POST /tx/:txId/commit
 *   POST /tx/:txId/rollback
 *   POST /tx/:txId/inject-failure    performs a real constraint-violating operation
 * Every /tx/:txId route requires the X-Tx-Token header.
 */
export function mountTxRoutes(router, registry, { insideView, committedView, injectFailure }) {
  const authTx = (req) => {
    const token = req.get('x-tx-token');
    if (!token) throw new ApiError(401, 'TX_TOKEN_REQUIRED', 'X-Tx-Token header is required');
    return registry.authorize(req.params.txId, token);
  };

  router.get('/tx', (req, res) => send(res, registry.list()));

  router.post('/tx/begin', async (req, res) => {
    const { tx, token } = await registry.begin();
    send(res, { ...tx, txToken: token }, { status: 201 });
  });

  router.get('/tx/:txId', (req, res) => send(res, registry.view(authTx(req))));

  router.get('/tx/:txId/lens', async (req, res) => {
    const tx = authTx(req);
    const inside = await registry.inspect(tx, (handle) => insideView(handle));
    const committed = await committedView();
    send(res, { txId: tx.id, inside, committed });
  });

  router.post('/tx/:txId/commit', async (req, res) => send(res, await registry.commit(authTx(req))));

  router.post('/tx/:txId/rollback', async (req, res) => send(res, await registry.rollback(authTx(req))));

  router.post('/tx/:txId/inject-failure', async (req, res) => {
    const tx = authTx(req);
    await injectFailure(tx, req.body ?? {});
    // injectFailure always throws (the database rejects the operation). Reaching here is a bug.
    throw new ApiError(500, 'INJECTION_DID_NOT_FAIL', 'The injected operation unexpectedly succeeded');
  });
}
