// MySQL data access. Every function takes `q`: either the pool (committed data,
// autocommit) or a transaction's dedicated connection (sees pending changes).
import { ApiError } from '../shared/http.mjs';

// ---------- warehouses ----------

export async function listWarehouses(q) {
  const [rows] = await q.query(
    `SELECT w.id, w.code, w.name, w.region, w.created_at AS createdAt,
            COALESCE(SUM(i.quantity), 0) AS totalUnits, COUNT(i.item_id) AS itemTypes
       FROM warehouses w LEFT JOIN inventory i ON i.warehouse_id = w.id
      GROUP BY w.id ORDER BY w.code`);
  return rows.map((r) => ({ ...r, totalUnits: Number(r.totalUnits) }));
}

export async function getWarehouse(q, id) {
  const [[row]] = await q.query('SELECT id, code, name, region, created_at AS createdAt FROM warehouses WHERE id = ?', [id]);
  if (!row) throw new ApiError(404, 'NOT_FOUND', `Warehouse ${id} not found`);
  return row;
}

export async function createWarehouse(q, { code, name, region }) {
  const [r] = await q.query('INSERT INTO warehouses (code, name, region) VALUES (?, ?, ?)', [code, name, region]);
  return getWarehouse(q, r.insertId);
}

export async function updateWarehouse(q, id, fields) {
  const [r] = await q.query('UPDATE warehouses SET ? WHERE id = ?', [fields, id]);
  if (r.affectedRows === 0) throw new ApiError(404, 'NOT_FOUND', `Warehouse ${id} not found`);
  return getWarehouse(q, id);
}

export async function deleteWarehouse(q, id) {
  const existing = await getWarehouse(q, id);
  await q.query('DELETE FROM warehouses WHERE id = ?', [id]); // FK RESTRICT protects stocked warehouses
  return existing;
}

// ---------- relief items ----------

export async function listItems(q) {
  const [rows] = await q.query(
    `SELECT r.id, r.sku, r.name, r.category, r.unit, r.created_at AS createdAt,
            COALESCE(SUM(i.quantity), 0) AS totalUnits
       FROM relief_items r LEFT JOIN inventory i ON i.item_id = r.id
      GROUP BY r.id ORDER BY r.sku`);
  return rows.map((r) => ({ ...r, totalUnits: Number(r.totalUnits) }));
}

export async function getItem(q, id) {
  const [[row]] = await q.query('SELECT id, sku, name, category, unit, created_at AS createdAt FROM relief_items WHERE id = ?', [id]);
  if (!row) throw new ApiError(404, 'NOT_FOUND', `Relief item ${id} not found`);
  return row;
}

export async function createItem(q, { sku, name, category, unit }) {
  const [r] = await q.query('INSERT INTO relief_items (sku, name, category, unit) VALUES (?, ?, ?, ?)', [sku, name, category, unit]);
  return getItem(q, r.insertId);
}

export async function updateItem(q, id, fields) {
  const [r] = await q.query('UPDATE relief_items SET ? WHERE id = ?', [fields, id]);
  if (r.affectedRows === 0) throw new ApiError(404, 'NOT_FOUND', `Relief item ${id} not found`);
  return getItem(q, id);
}

export async function deleteItem(q, id) {
  const existing = await getItem(q, id);
  await q.query('DELETE FROM relief_items WHERE id = ?', [id]);
  return existing;
}

// ---------- inventory ----------

export async function listInventory(q, { warehouseId } = {}) {
  const [rows] = await q.query(
    `SELECT i.warehouse_id AS warehouseId, w.code AS warehouseCode, w.name AS warehouseName,
            i.item_id AS itemId, r.sku, r.name AS itemName, r.unit, i.quantity, i.updated_at AS updatedAt
       FROM inventory i
       JOIN warehouses w   ON w.id = i.warehouse_id
       JOIN relief_items r ON r.id = i.item_id
      WHERE (? IS NULL OR i.warehouse_id = ?)
      ORDER BY w.code, r.sku`, [warehouseId ?? null, warehouseId ?? null]);
  return rows;
}

async function getInventoryRow(q, warehouseId, itemId) {
  const rows = await findInventoryRow(q, warehouseId, itemId);
  if (!rows) throw new ApiError(404, 'NOT_FOUND', `No inventory row for warehouse ${warehouseId}, item ${itemId}`);
  return rows;
}

async function findInventoryRow(q, warehouseId, itemId) {
  const [[row]] = await q.query(
    `SELECT i.warehouse_id AS warehouseId, w.code AS warehouseCode, i.item_id AS itemId, r.sku, i.quantity
       FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id JOIN relief_items r ON r.id = i.item_id
      WHERE i.warehouse_id = ? AND i.item_id = ?`, [warehouseId, itemId]);
  return row ?? null;
}

/** Sets the stock level of one item in one warehouse (creates the row if needed). */
export async function setInventory(q, { warehouseId, itemId, quantity }) {
  await q.query(
    `INSERT INTO inventory (warehouse_id, item_id, quantity) VALUES (?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE quantity = n.quantity`, [warehouseId, itemId, quantity]);
  return getInventoryRow(q, warehouseId, itemId);
}

export async function deleteInventory(q, warehouseId, itemId) {
  const existing = await getInventoryRow(q, warehouseId, itemId);
  await q.query('DELETE FROM inventory WHERE warehouse_id = ? AND item_id = ?', [warehouseId, itemId]);
  return existing;
}

// ---------- stock transfers (the main transaction) ----------

export async function listTransfers(q, limit = 50) {
  const [rows] = await q.query(
    `SELECT t.id, t.from_warehouse_id AS fromWarehouseId, fw.code AS fromCode,
            t.to_warehouse_id AS toWarehouseId, tw.code AS toCode,
            t.item_id AS itemId, r.sku, r.name AS itemName, t.quantity, t.note, t.created_at AS createdAt
       FROM stock_transfers t
       JOIN warehouses fw  ON fw.id = t.from_warehouse_id
       JOIN warehouses tw  ON tw.id = t.to_warehouse_id
       JOIN relief_items r ON r.id = t.item_id
      ORDER BY t.id DESC LIMIT ?`, [limit]);
  return rows;
}

/**
 * Moves stock between warehouses. Three statements that must succeed together:
 *   1. subtract from the source   (CHECK quantity >= 0 rejects over-transfers)
 *   2. add to the destination     (creates the inventory row if missing)
 *   3. record the transfer
 * The caller decides the transaction boundary (interactive tx or a short autocommit tx).
 */
export async function transferStock(q, { fromWarehouseId, toWarehouseId, itemId, quantity, note = null }) {
  if (fromWarehouseId === toWarehouseId) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Source and destination warehouses must differ');
  }
  const [sub] = await q.query(
    'UPDATE inventory SET quantity = quantity - ? WHERE warehouse_id = ? AND item_id = ?',
    [quantity, fromWarehouseId, itemId]);
  if (sub.affectedRows === 0) {
    throw new ApiError(404, 'NO_SOURCE_STOCK', `Warehouse ${fromWarehouseId} holds no stock of item ${itemId}`);
  }
  await q.query(
    `INSERT INTO inventory (warehouse_id, item_id, quantity) VALUES (?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE quantity = inventory.quantity + n.quantity`,
    [toWarehouseId, itemId, quantity]);
  const [ins] = await q.query(
    'INSERT INTO stock_transfers (from_warehouse_id, to_warehouse_id, item_id, quantity, note) VALUES (?, ?, ?, ?, ?)',
    [fromWarehouseId, toWarehouseId, itemId, quantity, note]);
  const [[transfer]] = await q.query(
    `SELECT t.id, fw.code AS fromCode, tw.code AS toCode, r.sku, t.quantity, t.note
       FROM stock_transfers t JOIN warehouses fw ON fw.id = t.from_warehouse_id
       JOIN warehouses tw ON tw.id = t.to_warehouse_id JOIN relief_items r ON r.id = t.item_id
      WHERE t.id = ?`, [ins.insertId]);
  return transfer;
}

/** Picks a source/destination for the over-transfer failure demo (lowest stock row). */
export async function pickOverTransfer(q, { fromWarehouseId, toWarehouseId, itemId } = {}) {
  let row;
  if (fromWarehouseId && itemId) {
    row = await getInventoryRow(q, fromWarehouseId, itemId);
  } else {
    const [[r]] = await q.query(
      `SELECT i.warehouse_id AS warehouseId, i.item_id AS itemId, i.quantity
         FROM inventory i ORDER BY i.quantity ASC, i.warehouse_id, i.item_id LIMIT 1`);
    if (!r) throw new ApiError(409, 'NO_INVENTORY', 'There is no inventory to use for the failure demo');
    row = r;
  }
  let destination = toWarehouseId;
  if (!destination || destination === row.warehouseId) {
    const [[w]] = await q.query('SELECT id FROM warehouses WHERE id <> ? ORDER BY id LIMIT 1', [row.warehouseId]);
    if (!w) throw new ApiError(409, 'NO_DESTINATION', 'A second warehouse is needed for the failure demo');
    destination = w.id;
  }
  return { fromWarehouseId: row.warehouseId, toWarehouseId: destination, itemId: row.itemId, quantity: row.quantity + 1 };
}

// ---------- overview, snapshot, audit ----------

export async function overview(q) {
  const [[counts]] = await q.query(
    `SELECT (SELECT COUNT(*) FROM warehouses) AS warehouses,
            (SELECT COUNT(*) FROM relief_items) AS items,
            (SELECT COALESCE(SUM(quantity), 0) FROM inventory) AS totalUnits,
            (SELECT COUNT(*) FROM stock_transfers) AS transfers,
            (SELECT COUNT(*) FROM stock_transfers WHERE created_at >= CURDATE()) AS transfersToday`);
  const [lowStock] = await q.query(
    `SELECT w.code AS warehouseCode, r.sku, r.name AS itemName, i.quantity
       FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id JOIN relief_items r ON r.id = i.item_id
      WHERE i.quantity < 50 ORDER BY i.quantity ASC LIMIT 10`);
  const [byCategory] = await q.query(
    `SELECT r.category, COALESCE(SUM(i.quantity), 0) AS units
       FROM relief_items r LEFT JOIN inventory i ON i.item_id = r.id GROUP BY r.category ORDER BY r.category`);
  return {
    counts: { ...counts, totalUnits: Number(counts.totalUnits) },
    lowStock,
    unitsByCategory: byCategory.map((c) => ({ ...c, units: Number(c.units) })),
  };
}

/** State used for before/after snapshots and the Isolation Lens. */
export async function snapshot(q) {
  const [inventory] = await q.query(
    `SELECT i.warehouse_id AS warehouseId, w.code AS warehouseCode, i.item_id AS itemId, r.sku, i.quantity
       FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id JOIN relief_items r ON r.id = i.item_id
      ORDER BY w.code, r.sku`);
  const [warehouses] = await q.query('SELECT id, code, name, region FROM warehouses ORDER BY id');
  const [items] = await q.query('SELECT id, sku, name, category, unit FROM relief_items ORDER BY id');
  const [[{ transferCount }]] = await q.query('SELECT COUNT(*) AS transferCount FROM stock_transfers');
  const [latestTransfers] = await q.query(
    `SELECT t.id, fw.code AS fromCode, tw.code AS toCode, r.sku, t.quantity
       FROM stock_transfers t JOIN warehouses fw ON fw.id = t.from_warehouse_id
       JOIN warehouses tw ON tw.id = t.to_warehouse_id JOIN relief_items r ON r.id = t.item_id
      ORDER BY t.id DESC LIMIT 10`);
  return { inventory, warehouses, items, transferCount, latestTransfers };
}

export const snapshotKeys = {
  inventory: (r) => `${r.warehouseId}:${r.itemId}`,
  warehouses: (r) => String(r.id),
  items: (r) => String(r.id),
};

const OUTCOME_BY_ENTRY = { BEGIN: 'ok', COMMIT: 'committed', ROLLBACK: 'rolled_back', EXPIRED: 'expired' };

/** Persists a finished transaction's timeline (called after COMMIT/ROLLBACK, outside the transaction). */
export async function writeTxAudit(q, view) {
  const finalOutcome = view.status === 'committed' ? 'committed' : view.status === 'expired' ? 'expired' : 'rolled_back';
  const rows = view.timeline.map((e) => [
    view.txId,
    e.type === 'OPERATION' ? e.operation.slice(0, 40) : e.type,
    e.type === 'OPERATION' ? (e.status === 'failed' ? 'error' : finalOutcome) : OUTCOME_BY_ENTRY[e.type],
    JSON.stringify({ summary: e.summary, statement: e.statement, reason: e.reason, error: e.error }),
    new Date(e.at),
  ]);
  if (rows.length) await q.query('INSERT INTO audit_log (tx_id, event, outcome, detail, created_at) VALUES ?', [rows]);
}

export async function writeAudit(q, event, outcome, detail) {
  await q.query('INSERT INTO audit_log (event, outcome, detail) VALUES (?, ?, ?)', [event.slice(0, 40), outcome, JSON.stringify(detail ?? {})]);
}

export async function listAudit(q, limit = 100) {
  const [rows] = await q.query(
    'SELECT id, tx_id AS txId, event, outcome, detail, created_at AS createdAt FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
  return rows;
}
