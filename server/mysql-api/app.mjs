// MySQL API — Central Command (warehouses, relief items, inventory, stock transfers).
// Talks ONLY to MySQL. Mounted under /api/mysql.
import express from 'express';
import { z } from 'zod';
import { config } from '../shared/config.mjs';
import { createBaseApp, errorHandler, notFoundHandler, send, validate, intParam, ApiError } from '../shared/http.mjs';
import { TxRegistry } from '../shared/tx-registry.mjs';
import { createTxAware, mountTxRoutes } from '../shared/tx-routes.mjs';
import { createMysqlDb, mapMysqlError } from './db.mjs';
import * as repo from './repo.mjs';

// ---------- request schemas ----------
const code = z.string().trim().regex(/^[A-Z0-9-]{2,10}$/, 'use 2–10 uppercase letters, digits or dashes');
const sku = z.string().trim().regex(/^[A-Z0-9-]{2,20}$/, 'use 2–20 uppercase letters, digits or dashes');
const text = (min, max) => z.string().trim().min(min).max(max);
const id = z.number().int().positive();
const qty = z.number().int().min(0).max(1_000_000);

const warehouseCreate = z.strictObject({ code, name: text(2, 100), region: text(2, 60) });
const warehouseUpdate = warehouseCreate.partial().refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const itemCreate = z.strictObject({
  sku, name: text(2, 100), category: z.enum(['food', 'water', 'hygiene', 'medical', 'shelter']), unit: text(1, 20),
});
const itemUpdate = itemCreate.partial().refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const inventorySet = z.strictObject({ warehouseId: id, itemId: id, quantity: qty });
const transferCreate = z.strictObject({
  fromWarehouseId: id, toWarehouseId: id, itemId: id,
  quantity: z.number().int().positive().max(1_000_000),
  note: z.string().trim().max(255).optional(),
});
const injectBody = z.strictObject({ fromWarehouseId: id.optional(), toWarehouseId: id.optional(), itemId: id.optional() });

export function createMysqlApi({ dbOverrides, idleTimeoutMs = config.txIdleTimeoutMs, sweepIntervalMs = 1000 } = {}) {
  const db = createMysqlDb(dbOverrides);
  const { pool } = db;

  const registry = new TxRegistry({
    name: 'mysql',
    idleTimeoutMs,
    maxActive: 20,
    driver: {
      labels: { begin: 'START TRANSACTION', commit: 'COMMIT', rollback: 'ROLLBACK' },
      async begin() {
        const conn = await pool.getConnection(); // dedicated connection for this transaction only
        try {
          await conn.query('START TRANSACTION');
        } catch (err) {
          conn.release();
          throw err;
        }
        return conn;
      },
      commit: (conn) => conn.query('COMMIT'),
      rollback: (conn) => conn.query('ROLLBACK'),
      release: async (conn, { broken }) => (broken ? conn.destroy() : conn.release()),
      snapshot: () => repo.snapshot(pool),
      snapshotKeys: repo.snapshotKeys,
    },
    // Audit rows are written with the POOL (autocommit), after the transaction has ended,
    // so rolled-back and expired transactions are recorded too.
    onFinalized: (view) => repo.writeTxAudit(pool, view),
  }).start(sweepIntervalMs);

  /** Runs fn in its own short transaction (used when the request is not part of an interactive one). */
  async function autocommit(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.query('START TRANSACTION');
      const out = await fn(conn);
      await conn.query('COMMIT');
      return out;
    } catch (err) {
      await conn.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  const { write, read } = createTxAware({
    registry,
    autocommit,
    auditDirect: (event, outcome, detail) => repo.writeAudit(pool, event, outcome, detail),
  });

  const r = express.Router();

  // ---------- health & overview ----------
  r.get('/health', async (req, res) => {
    try {
      const info = await db.ping();
      send(res, {
        service: 'mysql-api', database: 'MySQL', status: 'up', version: info.version, schema: info.db,
        activeTransactions: registry.active.size, uptimeSeconds: Math.round(process.uptime()),
      });
    } catch (err) {
      throw new ApiError(503, 'DB_UNAVAILABLE', `MySQL is unavailable (${err.code ?? err.message})`);
    }
  });

  r.get('/overview', async (req, res) => {
    const { result, meta } = await read(req, (conn) => repo.overview(conn ?? pool));
    send(res, { ...result, activeTransactions: registry.active.size }, { meta });
  });

  // ---------- warehouses ----------
  r.get('/warehouses', async (req, res) => {
    const { result, meta } = await read(req, (conn) => repo.listWarehouses(conn ?? pool));
    send(res, result, { meta });
  });
  r.get('/warehouses/:id', async (req, res) => {
    const wid = intParam(req.params.id);
    const { result, meta } = await read(req, (conn) => repo.getWarehouse(conn ?? pool, wid));
    send(res, result, { meta });
  });
  r.post('/warehouses', async (req, res) => {
    const body = validate(warehouseCreate, req.body);
    const { result, meta } = await write(req, 'create warehouse', async (conn) => {
      const w = await repo.createWarehouse(conn, body);
      return { result: w, summary: `Created warehouse ${w.code}` };
    });
    send(res, result, { status: 201, meta });
  });
  r.put('/warehouses/:id', async (req, res) => {
    const wid = intParam(req.params.id);
    const body = validate(warehouseUpdate, req.body);
    const { result, meta } = await write(req, 'update warehouse', async (conn) => {
      const w = await repo.updateWarehouse(conn, wid, body);
      return { result: w, summary: `Updated warehouse ${w.code}` };
    });
    send(res, result, { meta });
  });
  r.delete('/warehouses/:id', async (req, res) => {
    const wid = intParam(req.params.id);
    const { result, meta } = await write(req, 'delete warehouse', async (conn) => {
      const w = await repo.deleteWarehouse(conn, wid);
      return { result: w, summary: `Deleted warehouse ${w.code}` };
    });
    send(res, result, { meta });
  });

  // ---------- relief items ----------
  r.get('/items', async (req, res) => {
    const { result, meta } = await read(req, (conn) => repo.listItems(conn ?? pool));
    send(res, result, { meta });
  });
  r.post('/items', async (req, res) => {
    const body = validate(itemCreate, req.body);
    const { result, meta } = await write(req, 'create item', async (conn) => {
      const it = await repo.createItem(conn, body);
      return { result: it, summary: `Created item ${it.sku}` };
    });
    send(res, result, { status: 201, meta });
  });
  r.put('/items/:id', async (req, res) => {
    const iid = intParam(req.params.id);
    const body = validate(itemUpdate, req.body);
    const { result, meta } = await write(req, 'update item', async (conn) => {
      const it = await repo.updateItem(conn, iid, body);
      return { result: it, summary: `Updated item ${it.sku}` };
    });
    send(res, result, { meta });
  });
  r.delete('/items/:id', async (req, res) => {
    const iid = intParam(req.params.id);
    const { result, meta } = await write(req, 'delete item', async (conn) => {
      const it = await repo.deleteItem(conn, iid);
      return { result: it, summary: `Deleted item ${it.sku}` };
    });
    send(res, result, { meta });
  });

  // ---------- inventory ----------
  r.get('/inventory', async (req, res) => {
    const warehouseId = req.query.warehouseId ? intParam(req.query.warehouseId, 'warehouseId') : undefined;
    const { result, meta } = await read(req, (conn) => repo.listInventory(conn ?? pool, { warehouseId }));
    send(res, result, { meta });
  });
  r.put('/inventory', async (req, res) => {
    const body = validate(inventorySet, req.body);
    const { result, meta } = await write(req, 'set stock level', async (conn) => {
      const row = await repo.setInventory(conn, body);
      return { result: row, summary: `${row.warehouseCode} ${row.sku} set to ${row.quantity}` };
    });
    send(res, result, { meta });
  });
  r.delete('/inventory/:warehouseId/:itemId', async (req, res) => {
    const warehouseId = intParam(req.params.warehouseId, 'warehouseId');
    const itemId = intParam(req.params.itemId, 'itemId');
    const { result, meta } = await write(req, 'delete stock row', async (conn) => {
      const row = await repo.deleteInventory(conn, warehouseId, itemId);
      return { result: row, summary: `Removed ${row.sku} from ${row.warehouseCode}` };
    });
    send(res, result, { meta });
  });

  // ---------- stock transfers (main transaction) ----------
  r.get('/transfers', async (req, res) => {
    const { result, meta } = await read(req, (conn) => repo.listTransfers(conn ?? pool));
    send(res, result, { meta });
  });
  r.post('/transfers', async (req, res) => {
    const body = validate(transferCreate, req.body);
    const { result, meta } = await write(req, 'stock transfer', async (conn) => {
      const t = await repo.transferStock(conn, body);
      return { result: t, summary: `Moved ${t.quantity} × ${t.sku} from ${t.fromCode} to ${t.toCode}` };
    });
    send(res, result, { status: 201, meta });
  });

  // ---------- audit trail ----------
  r.get('/audit', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    send(res, await repo.listAudit(pool, limit));
  });

  // ---------- interactive transactions ----------
  mountTxRoutes(r, registry, {
    insideView: (conn) => repo.snapshot(conn),
    committedView: () => repo.snapshot(pool), // a different pooled connection: sees committed data only
    injectFailure: async (tx, body) => {
      const opts = validate(injectBody, body);
      await registry.run(tx, 'failure injection: over-transfer', async (conn) => {
        const plan = await repo.pickOverTransfer(conn, opts);
        const t = await repo.transferStock(conn, { ...plan, note: 'failure injection' }); // CHECK constraint rejects this
        return { result: t, summary: 'unexpected success' };
      });
    },
  });

  const app = createBaseApp();
  app.use('/api/mysql', r);
  app.use(notFoundHandler);
  app.use(errorHandler(mapMysqlError));

  return {
    app,
    registry,
    db,
    async close() {
      await registry.shutdown();
      await db.close();
    },
  };
}
