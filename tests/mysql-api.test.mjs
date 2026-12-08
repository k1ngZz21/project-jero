// Integration tests for the MySQL API against the real MySQL 8 TEST database (reliefnet_test).
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createMysqlApi } from '../server/mysql-api/app.mjs';
import { resetMysqlTestData } from '../server/mysql-api/test-reset.mjs';

const BASE = '/api/mysql';
let api;
let http;
let ids; // looked up by code/sku after each reset (auto-increment ids change)

async function lookupIds(pool) {
  const [w] = await pool.query('SELECT id, code FROM warehouses');
  const [i] = await pool.query('SELECT id, sku FROM relief_items');
  return {
    wh: Object.fromEntries(w.map((r) => [r.code, r.id])),
    item: Object.fromEntries(i.map((r) => [r.sku, r.id])),
  };
}

/** Committed stock, read on a separate pooled connection (never inside a test transaction). */
async function stock(code, sku) {
  const [[row]] = await api.db.pool.query(
    `SELECT i.quantity FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
     JOIN relief_items r ON r.id = i.item_id WHERE w.code = ? AND r.sku = ?`, [code, sku]);
  return row?.quantity ?? null;
}

async function count(table) {
  const [[{ n }]] = await api.db.pool.query(`SELECT COUNT(*) AS n FROM ${table}`);
  return n;
}

async function begin() {
  const res = await http.post(`${BASE}/tx/begin`).expect(201);
  return { id: res.body.data.txId, token: res.body.data.txToken };
}
const txh = (tx) => ({ 'X-Tx-Id': tx.id, 'X-Tx-Token': tx.token });

beforeAll(async () => {
  api = createMysqlApi();
  http = request(api.app);
  const [[{ db }]] = await api.db.pool.query('SELECT DATABASE() AS db');
  expect(db).toBe('reliefnet_test'); // never run against the development database
});

beforeEach(async () => {
  await resetMysqlTestData(api.db.pool);
  ids = await lookupIds(api.db.pool);
});

afterAll(async () => {
  await api?.close();
});

describe('health and availability', () => {
  it('reports MySQL 8 as up', async () => {
    const res = await http.get(`${BASE}/health`).expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data).toMatchObject({ service: 'mysql-api', status: 'up', schema: 'reliefnet_test' });
    expect(res.body.data.version).toMatch(/^8\./);
  });

  it('returns 503 DB_UNAVAILABLE when MySQL cannot be reached', async () => {
    const down = createMysqlApi({ dbOverrides: { port: 1, connectTimeout: 1000 } });
    try {
      const h = await request(down.app).get(`${BASE}/health`).expect(503);
      expect(h.body).toMatchObject({ ok: false, error: { code: 'DB_UNAVAILABLE' } });
      const l = await request(down.app).get(`${BASE}/warehouses`).expect(503);
      expect(l.body.error.code).toBe('DB_UNAVAILABLE');
    } finally {
      await down.close();
    }
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await http.get(`${BASE}/nope`).expect(404);
    expect(res.body).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('CRUD', () => {
  it('creates, reads, updates and deletes a warehouse', async () => {
    const created = await http.post(`${BASE}/warehouses`).send({ code: 'WH-BOH', name: 'Bohol Depot', region: 'Central Visayas' }).expect(201);
    const wid = created.body.data.id;
    expect(created.body.meta).toMatchObject({ pending: false, committed: true });
    await http.get(`${BASE}/warehouses/${wid}`).expect(200);
    const updated = await http.put(`${BASE}/warehouses/${wid}`).send({ name: 'Bohol Main Depot' }).expect(200);
    expect(updated.body.data.name).toBe('Bohol Main Depot');
    await http.delete(`${BASE}/warehouses/${wid}`).expect(200);
    await http.get(`${BASE}/warehouses/${wid}`).expect(404);
  });

  it('creates, updates and deletes a relief item and a stock row', async () => {
    const item = await http.post(`${BASE}/items`).send({ sku: 'BLANKET', name: 'Blanket', category: 'shelter', unit: 'piece' }).expect(201);
    const iid = item.body.data.id;
    await http.put(`${BASE}/items/${iid}`).send({ unit: 'pc' }).expect(200);
    const set = await http.put(`${BASE}/inventory`).send({ warehouseId: ids.wh['WH-CEB'], itemId: iid, quantity: 70 }).expect(200);
    expect(set.body.data.quantity).toBe(70);
    await http.delete(`${BASE}/inventory/${ids.wh['WH-CEB']}/${iid}`).expect(200);
    await http.delete(`${BASE}/items/${iid}`).expect(200);
  });

  it('lists inventory, transfers, overview and audit', async () => {
    expect((await http.get(`${BASE}/inventory`).expect(200)).body.data).toHaveLength(18);
    await http.get(`${BASE}/transfers`).expect(200);
    const ov = await http.get(`${BASE}/overview`).expect(200);
    expect(ov.body.data.counts.warehouses).toBe(3);
    expect((await http.get(`${BASE}/audit`).expect(200)).body.data.length).toBeGreaterThan(0);
  });

  it('rejects invalid input with 400 and field details', async () => {
    const res = await http.post(`${BASE}/warehouses`).send({ code: 'bad code!', name: '' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toEqual(expect.arrayContaining(['code', 'name', 'region']));
  });

  it('rejects unknown fields (no mass assignment)', async () => {
    const res = await http.put(`${BASE}/warehouses/${ids.wh['WH-CEB']}`).send({ id: 999 }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects malformed JSON and bad ids', async () => {
    await http.post(`${BASE}/warehouses`).set('Content-Type', 'application/json').send('{"code":').expect(400);
    await http.get(`${BASE}/warehouses/abc`).expect(400);
  });

  it('maps UNIQUE and FOREIGN KEY violations from MySQL', async () => {
    const dup = await http.post(`${BASE}/warehouses`).send({ code: 'WH-CEB', name: 'Duplicate', region: 'Central Visayas' }).expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_ENTRY');
    const inUse = await http.delete(`${BASE}/warehouses/${ids.wh['WH-CEB']}`).expect(409);
    expect(inUse.body.error.code).toBe('ROW_IN_USE');
  });
});

describe('stock transfer without an interactive transaction', () => {
  it('moves stock atomically and persists it', async () => {
    const res = await http.post(`${BASE}/transfers`).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['RICE-5KG'], quantity: 100,
    }).expect(201);
    expect(res.body.data).toMatchObject({ fromCode: 'WH-CEB', toCode: 'WH-TAC', sku: 'RICE-5KG', quantity: 100 });
    expect(await stock('WH-CEB', 'RICE-5KG')).toBe(1100);
    expect(await stock('WH-TAC', 'RICE-5KG')).toBe(250);
  });

  it('over-transfer is rejected by the CHECK constraint and nothing changes', async () => {
    const res = await http.post(`${BASE}/transfers`).send({
      fromWarehouseId: ids.wh['WH-TAC'], toWarehouseId: ids.wh['WH-CEB'], itemId: ids.item['RICE-5KG'], quantity: 151,
    }).expect(422);
    expect(res.body.error.code).toBe('CHECK_CONSTRAINT_VIOLATED');
    expect(res.body.error.message).toMatch(/chk_inventory_quantity_non_negative/);
    expect(await stock('WH-TAC', 'RICE-5KG')).toBe(150);
    expect(await stock('WH-CEB', 'RICE-5KG')).toBe(1200);
    expect(await count('stock_transfers')).toBe(0);
  });
});

describe('interactive transaction: COMMIT', () => {
  it('keeps changes pending (invisible to others) until COMMIT, then persists them', async () => {
    const tx = await begin();
    const body = { fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['WATER-6L'], quantity: 300 };
    const t = await http.post(`${BASE}/transfers`).set(txh(tx)).send(body).expect(201);
    expect(t.body.meta).toMatchObject({ pending: true, committed: false, txId: tx.id });

    // Another client (no transaction) still sees the committed values.
    expect(await stock('WH-CEB', 'WATER-6L')).toBe(2400);
    const outside = await http.get(`${BASE}/inventory`).expect(200);
    expect(outside.body.data.find((r) => r.warehouseCode === 'WH-TAC' && r.sku === 'WATER-6L').quantity).toBe(300);

    // Isolation Lens: inside sees the pending change, committed view does not.
    const lens = await http.get(`${BASE}/tx/${tx.id}/lens`).set('X-Tx-Token', tx.token).expect(200);
    const pick = (snap) => snap.inventory.find((r) => r.warehouseCode === 'WH-TAC' && r.sku === 'WATER-6L').quantity;
    expect(pick(lens.body.data.inside)).toBe(600);
    expect(pick(lens.body.data.committed)).toBe(300);

    const done = await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    expect(done.body.data.status).toBe('committed');
    expect(done.body.data.timeline.map((e) => e.type)).toEqual(['BEGIN', 'OPERATION', 'COMMIT']);
    expect(done.body.data.diff.inventory.changed).toHaveLength(2);

    expect(await stock('WH-CEB', 'WATER-6L')).toBe(2100);
    expect(await stock('WH-TAC', 'WATER-6L')).toBe(600);
    expect(await count('stock_transfers')).toBe(1);

    const [audit] = await api.db.pool.query('SELECT event, outcome FROM audit_log WHERE tx_id = ? ORDER BY id', [tx.id]);
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'committed', 'committed']);
  });

  it('supports several operations (including CRUD) in one transaction', async () => {
    const tx = await begin();
    const wh = await http.post(`${BASE}/warehouses`).set(txh(tx)).send({ code: 'WH-ORM', name: 'Ormoc Depot', region: 'Eastern Visayas' }).expect(201);
    await http.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: wh.body.data.id, itemId: ids.item['HYG-KIT'], quantity: 50,
    }).expect(201);
    expect(await count('warehouses')).toBe(3); // still invisible outside
    await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    expect(await count('warehouses')).toBe(4);
    expect(await stock('WH-ORM', 'HYG-KIT')).toBe(50);
  });
});

describe('interactive transaction: ROLLBACK', () => {
  it('discards every pending change', async () => {
    const tx = await begin();
    await http.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-ILO'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['MED-FAK'], quantity: 30,
    }).expect(201);
    await http.post(`${BASE}/warehouses`).set(txh(tx)).send({ code: 'WH-TMP', name: 'Temp', region: 'Temp' }).expect(201);
    const res = await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
    expect(res.body.data.status).toBe('rolled_back');
    expect(res.body.data.operations.every((o) => o.status === 'rolled_back')).toBe(true);
    expect(res.body.data.diff.inventory.unchanged).toBe(true);
    expect(await stock('WH-ILO', 'MED-FAK')).toBe(80);
    expect(await stock('WH-TAC', 'MED-FAK')).toBe(25);
    expect(await count('warehouses')).toBe(3);
    expect(await count('stock_transfers')).toBe(0);
    const [audit] = await api.db.pool.query('SELECT outcome FROM audit_log WHERE tx_id = ? ORDER BY id', [tx.id]);
    expect(audit.at(-1).outcome).toBe('rolled_back');
  });
});

describe('failure injection', () => {
  it('a constraint violation rolls back the whole transaction, including earlier successful steps', async () => {
    const tx = await begin();
    await http.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-ILO'], itemId: ids.item['TARP-4X6'], quantity: 100,
    }).expect(201);
    const res = await http.post(`${BASE}/tx/${tx.id}/inject-failure`).set('X-Tx-Token', tx.token).send({}).expect(422);
    expect(res.body.error.code).toBe('CHECK_CONSTRAINT_VIOLATED');
    expect(res.body.transaction).toMatchObject({ txId: tx.id, status: 'rolled_back', autoRolledBack: true });

    // the earlier, valid transfer did not persist either
    expect(await stock('WH-CEB', 'TARP-4X6')).toBe(400);
    expect(await stock('WH-ILO', 'TARP-4X6')).toBe(150);
    expect(await count('stock_transfers')).toBe(0);

    const state = await http.get(`${BASE}/tx/${tx.id}`).set('X-Tx-Token', tx.token).expect(200);
    expect(state.body.data.status).toBe('rolled_back');
    // timeline = history as it happened; operations[] holds each change's final status
    expect(state.body.data.timeline.map((e) => `${e.type}:${e.status}`)).toEqual(['BEGIN:ok', 'OPERATION:pending', 'OPERATION:failed', 'ROLLBACK:ok']);
    expect(state.body.data.operations.map((o) => o.status)).toEqual(['rolled_back']);

    // the finished transaction can no longer be used
    const again = await http.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-ILO'], itemId: ids.item['TARP-4X6'], quantity: 1,
    }).expect(409);
    expect(again.body.error.code).toBe('TX_NOT_ACTIVE');

    const [audit] = await api.db.pool.query('SELECT outcome FROM audit_log WHERE tx_id = ? ORDER BY id', [tx.id]);
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'rolled_back', 'error', 'rolled_back']);
  });
});

describe('transaction ownership and safety', () => {
  it('rejects a wrong token (403), a missing token (401), unknown ids (404) and half headers (400)', async () => {
    const tx = await begin();
    expect((await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', 'stolen').expect(403)).body.error.code).toBe('TX_FORBIDDEN');
    expect((await http.post(`${BASE}/tx/${tx.id}/commit`).expect(401)).body.error.code).toBe('TX_TOKEN_REQUIRED');
    expect((await http.post(`${BASE}/tx/00000000-0000-0000-0000-000000000000/commit`).set('X-Tx-Token', tx.token).expect(404)).body.error.code).toBe('TX_NOT_FOUND');
    await http.post(`${BASE}/warehouses`).set('X-Tx-Id', tx.id).send({ code: 'WH-X', name: 'X x', region: 'X x' }).expect(400);
    await http.post(`${BASE}/warehouses`).set({ 'X-Tx-Id': tx.id, 'X-Tx-Token': 'stolen' }).send({ code: 'WH-X', name: 'X x', region: 'X x' }).expect(403);
    await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
  });

  it('never exposes tokens in the transaction list', async () => {
    const tx = await begin();
    const list = await http.get(`${BASE}/tx`).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(tx.token);
    await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
  });

  it('a write blocked by another transaction\'s row lock fails with 409 instead of hanging', async () => {
    const tx = await begin();
    await http.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['CAN-SARD'], quantity: 10,
    }).expect(201);
    const blocked = await http.post(`${BASE}/transfers`).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-ILO'], itemId: ids.item['CAN-SARD'], quantity: 10,
    }).expect(409);
    expect(blocked.body.error.code).toBe('LOCK_WAIT_TIMEOUT');
    await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
    expect(await stock('WH-CEB', 'CAN-SARD')).toBe(5000);
  }, 15000);

  it('rolls back an idle transaction after the timeout', async () => {
    const quick = createMysqlApi({ idleTimeoutMs: 300, sweepIntervalMs: 100 });
    try {
      const h = request(quick.app);
      const b = await h.post(`${BASE}/tx/begin`).expect(201);
      const tx = { id: b.body.data.txId, token: b.body.data.txToken };
      await h.post(`${BASE}/transfers`).set(txh(tx)).send({
        fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['RICE-5KG'], quantity: 5,
      }).expect(201);
      await new Promise((r) => setTimeout(r, 900));
      const state = await h.get(`${BASE}/tx/${tx.id}`).set('X-Tx-Token', tx.token).expect(200);
      expect(state.body.data.status).toBe('expired');
      await h.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(409);
      expect(await stock('WH-CEB', 'RICE-5KG')).toBe(1200);
    } finally {
      await quick.close();
    }
  });

  it('rolls back open transactions on shutdown', async () => {
    const temp = createMysqlApi();
    const h = request(temp.app);
    const b = await h.post(`${BASE}/tx/begin`).expect(201);
    const tx = { id: b.body.data.txId, token: b.body.data.txToken };
    await h.post(`${BASE}/transfers`).set(txh(tx)).send({
      fromWarehouseId: ids.wh['WH-CEB'], toWarehouseId: ids.wh['WH-TAC'], itemId: ids.item['HYG-KIT'], quantity: 7,
    }).expect(201);
    await temp.close();
    expect(await stock('WH-CEB', 'HYG-KIT')).toBe(600);
    const [audit] = await api.db.pool.query('SELECT detail FROM audit_log WHERE tx_id = ? ORDER BY id DESC LIMIT 1', [tx.id]);
    expect(audit[0].detail.reason).toMatch(/shutting down/);
  });
});
