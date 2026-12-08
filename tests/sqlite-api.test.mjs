// Integration tests for the SQLite API against the real TEST file (data/reliefnet.test.db).
import path from 'node:path';
import fs from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { config, ROOT_DIR } from '../server/shared/config.mjs';
import { createSqliteApi } from '../server/sqlite-api/app.mjs';
import { resetSqliteTestData } from '../server/sqlite-api/test-reset.mjs';
import { openHandle } from '../server/sqlite-api/db.mjs';

const BASE = '/api/sqlite';
const FILE = config.sqlite.file;
let api;
let http;
let probe; // independent read-only connection used to check committed state

const stock = (type) => probe.prepare('SELECT quantity FROM pack_stock WHERE pack_type = ?').get(type).quantity;
const count = (table) => probe.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

async function begin(h = http) {
  const res = await h.post(`${BASE}/tx/begin`).expect(201);
  return { id: res.body.data.txId, token: res.body.data.txToken };
}
const txh = (tx) => ({ 'X-Tx-Id': tx.id, 'X-Tx-Token': tx.token });

beforeAll(() => {
  expect(path.basename(FILE)).toBe('reliefnet.test.db'); // never the development file
  api = createSqliteApi();
  http = request(api.app);
  probe = openHandle(FILE);
});

beforeEach(() => {
  resetSqliteTestData(FILE);
});

afterAll(async () => {
  probe?.close();
  await api?.close();
});

describe('health and availability', () => {
  it('reports SQLite as up in WAL mode', async () => {
    const res = await http.get(`${BASE}/health`).expect(200);
    expect(res.body.data).toMatchObject({ service: 'sqlite-api', status: 'up', journalMode: 'wal' });
    expect(res.body.data.file).toMatch(/reliefnet\.test\.db$/);
  });

  it('returns 503 when the database file is missing, without creating it', async () => {
    const missing = path.join(ROOT_DIR, 'data', 'missing.test.db');
    const down = createSqliteApi({ file: missing });
    try {
      expect((await request(down.app).get(`${BASE}/health`).expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
      expect((await request(down.app).get(`${BASE}/families`).expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
      expect((await request(down.app).post(`${BASE}/tx/begin`).expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
      expect(fs.existsSync(missing)).toBe(false);
    } finally {
      await down.close();
    }
  });
});

describe('CRUD', () => {
  it('creates, reads, updates and deletes a family', async () => {
    const c = await http.post(`${BASE}/families`).send({ familyCode: 'FAM-0100', headName: 'Rosa Garcia', members: 6, barangay: 'Brgy. Rizal' }).expect(201);
    const fid = c.body.data.id;
    await http.get(`${BASE}/families/${fid}`).expect(200);
    expect((await http.put(`${BASE}/families/${fid}`).send({ members: 7 }).expect(200)).body.data.members).toBe(7);
    await http.delete(`${BASE}/families/${fid}`).expect(200);
    await http.get(`${BASE}/families/${fid}`).expect(404);
  });

  it('manages pack stock', async () => {
    await http.delete(`${BASE}/packs/medical`).expect(200);
    await http.post(`${BASE}/packs`).send({ packType: 'medical', label: 'Basic medical pack', quantity: 10 }).expect(201);
    expect((await http.put(`${BASE}/packs/medical`).send({ quantity: 12 }).expect(200)).body.data.quantity).toBe(12);
    await http.put(`${BASE}/packs/shelter`).send({ quantity: 1 }).expect(400); // not an allowed pack type
  });

  it('lists families, packs, distributions, overview and audit', async () => {
    expect((await http.get(`${BASE}/families`).expect(200)).body.data).toHaveLength(5);
    expect((await http.get(`${BASE}/packs`).expect(200)).body.data).toHaveLength(4);
    expect((await http.get(`${BASE}/distributions`).expect(200)).body.data).toHaveLength(1);
    expect((await http.get(`${BASE}/overview`).expect(200)).body.data.counts.families).toBe(5);
    expect((await http.get(`${BASE}/audit`).expect(200)).body.data.length).toBeGreaterThan(0);
  });

  it('validates input and rejects unknown fields', async () => {
    const bad = await http.post(`${BASE}/families`).send({ familyCode: 'X1', headName: '', members: 0 }).expect(400);
    expect(bad.body.error.details.map((d) => d.path)).toEqual(expect.arrayContaining(['familyCode', 'headName', 'members', 'barangay']));
    await http.put(`${BASE}/families/1`).send({ id: 9 }).expect(400);
    await http.post(`${BASE}/distributions`).send({ familyId: 1, packType: 'food', quantity: 0 }).expect(400);
  });

  it('maps UNIQUE and FOREIGN KEY violations from SQLite', async () => {
    const dup = await http.post(`${BASE}/families`).send({ familyCode: 'FAM-0001', headName: 'Someone', members: 1, barangay: 'Brgy. X' }).expect(409);
    expect(dup.body.error.code).toBe('UNIQUE_CONSTRAINT_VIOLATED');
    const fk = await http.delete(`${BASE}/families/1`).expect(409); // FAM-0001 already received a pack
    expect(fk.body.error.code).toBe('FOREIGN_KEY_VIOLATION');
    const fk2 = await http.post(`${BASE}/distributions`).send({ familyId: 999, packType: 'water' }).expect(409);
    expect(fk2.body.error.code).toBe('FOREIGN_KEY_VIOLATION');
    expect(stock('water')).toBe(80); // the stock decrement before the failed INSERT was rolled back
  });
});

describe('distribution without an interactive transaction', () => {
  it('issues a pack: stock decreases and the distribution is stored', async () => {
    const res = await http.post(`${BASE}/distributions`).send({ familyId: 2, packType: 'water' }).expect(201);
    expect(res.body.data).toMatchObject({ familyCode: 'FAM-0002', packType: 'water', quantity: 1 });
    expect(stock('water')).toBe(79);
    expect(count('distributions')).toBe(2);
  });

  it('duplicate distribution is rejected by UNIQUE and the stock change is undone', async () => {
    const res = await http.post(`${BASE}/distributions`).send({ familyId: 1, packType: 'food' }).expect(409);
    expect(res.body.error.code).toBe('UNIQUE_CONSTRAINT_VIOLATED');
    expect(res.body.error.message).toMatch(/distributions\.family_id, distributions\.pack_type, distributions\.day/);
    expect(stock('food')).toBe(119);
    expect(count('distributions')).toBe(1);
  });

  it('issuing more packs than in stock is rejected by the CHECK constraint', async () => {
    await http.put(`${BASE}/packs/medical`).send({ quantity: 3 }).expect(200);
    const res = await http.post(`${BASE}/distributions`).send({ familyId: 3, packType: 'medical', quantity: 5 }).expect(422);
    expect(res.body.error.code).toBe('CHECK_CONSTRAINT_VIOLATED');
    expect(stock('medical')).toBe(3);
  });

  it('cancelling a distribution returns its pack to stock', async () => {
    const d = await http.post(`${BASE}/distributions`).send({ familyId: 4, packType: 'hygiene' }).expect(201);
    expect(stock('hygiene')).toBe(44);
    await http.delete(`${BASE}/distributions/${d.body.data.id}`).expect(200);
    expect(stock('hygiene')).toBe(45);
  });
});

describe('interactive transaction: COMMIT', () => {
  it('pending changes are invisible to other connections until COMMIT', async () => {
    const tx = await begin();
    const fam = await http.post(`${BASE}/families`).set(txh(tx)).send({ familyCode: 'FAM-0200', headName: 'Carlo Mendoza', members: 4, barangay: 'Brgy. Mabini' }).expect(201);
    const d = await http.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: fam.body.data.id, packType: 'hygiene' }).expect(201);
    expect(d.body.meta).toMatchObject({ pending: true, txId: tx.id });

    expect(stock('hygiene')).toBe(45);
    expect(count('families')).toBe(5);
    expect((await http.get(`${BASE}/families`).expect(200)).body.data).toHaveLength(5); // non-tx reader

    const lens = await http.get(`${BASE}/tx/${tx.id}/lens`).set('X-Tx-Token', tx.token).expect(200);
    const hyg = (s) => s.packStock.find((p) => p.packType === 'hygiene').quantity;
    expect(hyg(lens.body.data.inside)).toBe(44);
    expect(hyg(lens.body.data.committed)).toBe(45);

    const done = await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    expect(done.body.data.status).toBe('committed');
    expect(done.body.data.diff.distributionsToday.added).toHaveLength(1);
    expect(stock('hygiene')).toBe(44);
    expect(count('families')).toBe(6);
    const audit = probe.prepare('SELECT event, outcome FROM audit_log WHERE tx_id = ? ORDER BY id').all(tx.id);
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'committed', 'committed', 'committed']);
  });
});

describe('interactive transaction: ROLLBACK', () => {
  it('discards every pending change', async () => {
    const tx = await begin();
    await http.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 2, packType: 'food' }).expect(201);
    await http.put(`${BASE}/packs/water`).set(txh(tx)).send({ quantity: 0 }).expect(200);
    const res = await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
    expect(res.body.data.status).toBe('rolled_back');
    expect(res.body.data.diff.packStock.unchanged).toBe(true);
    expect(stock('food')).toBe(119);
    expect(stock('water')).toBe(80);
    expect(count('distributions')).toBe(1);
  });
});

describe('failure injection', () => {
  it('a duplicate distribution rolls back the whole transaction, including earlier successful steps', async () => {
    const tx = await begin();
    await http.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 3, packType: 'water' }).expect(201);
    const res = await http.post(`${BASE}/tx/${tx.id}/inject-failure`).set('X-Tx-Token', tx.token).send({}).expect(409);
    expect(res.body.error.code).toBe('UNIQUE_CONSTRAINT_VIOLATED');
    expect(res.body.transaction).toMatchObject({ txId: tx.id, status: 'rolled_back', autoRolledBack: true });

    expect(stock('water')).toBe(80); // earlier valid issue undone
    expect(stock('food')).toBe(119); // decrement made by the failing step undone
    expect(count('distributions')).toBe(1);
    await http.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 3, packType: 'food' }).expect(409);

    const audit = probe.prepare('SELECT outcome FROM audit_log WHERE tx_id = ? ORDER BY id').all(tx.id);
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'rolled_back', 'error', 'rolled_back']);
  });
});

describe('SQLite write lock (BEGIN IMMEDIATE)', () => {
  it('a second writer is refused with 409 while a transaction is open; readers still see committed data', async () => {
    const tx = await begin();
    await http.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 5, packType: 'food' }).expect(201);

    const second = await http.post(`${BASE}/tx/begin`).expect(409);
    expect(second.body.error.code).toBe('WRITE_LOCK_HELD');
    const plain = await http.post(`${BASE}/distributions`).send({ familyId: 4, packType: 'water' }).expect(409);
    expect(plain.body.error.code).toBe('WRITE_LOCK_HELD');
    const packs = await http.get(`${BASE}/packs`).expect(200);
    expect(packs.body.data.find((p) => p.packType === 'food').quantity).toBe(119);

    await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    // the rejected write's audit entry waited for the lock and was stored after COMMIT
    const queued = probe.prepare("SELECT outcome, detail FROM audit_log WHERE event = 'issue relief pack' AND tx_id IS NULL").all();
    expect(queued).toHaveLength(1);
    expect(queued[0].outcome).toBe('error');
    expect(JSON.parse(queued[0].detail).queuedAt).toBeTruthy();
    await http.post(`${BASE}/tx/begin`).expect(201).then((r) =>
      http.post(`${BASE}/tx/${r.body.data.txId}/rollback`).set('X-Tx-Token', r.body.data.txToken).expect(200));
    expect(stock('food')).toBe(118);
  });
});

describe('transaction ownership and lifecycle', () => {
  it('rejects wrong or missing tokens', async () => {
    const tx = await begin();
    await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', 'nope').expect(403);
    await http.post(`${BASE}/tx/${tx.id}/rollback`).expect(401);
    await http.post(`${BASE}/distributions`).set({ 'X-Tx-Id': tx.id, 'X-Tx-Token': 'nope' }).send({ familyId: 2, packType: 'food' }).expect(403);
    await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
  });

  it('rolls back an idle transaction after the timeout and releases the write lock', async () => {
    const quick = createSqliteApi({ idleTimeoutMs: 300, sweepIntervalMs: 100 });
    try {
      const h = request(quick.app);
      const tx = await begin(h);
      await h.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 2, packType: 'medical' }).expect(201);
      await new Promise((r) => setTimeout(r, 900));
      expect((await h.get(`${BASE}/tx/${tx.id}`).set('X-Tx-Token', tx.token).expect(200)).body.data.status).toBe('expired');
      expect(stock('medical')).toBe(20);
      const next = await begin(h); // lock was released
      await h.post(`${BASE}/tx/${next.id}/rollback`).set('X-Tx-Token', next.token).expect(200);
    } finally {
      await quick.close();
    }
  });

  it('rolls back open transactions on shutdown', async () => {
    const temp = createSqliteApi();
    const h = request(temp.app);
    const tx = await begin(h);
    await h.post(`${BASE}/distributions`).set(txh(tx)).send({ familyId: 2, packType: 'hygiene' }).expect(201);
    await temp.close();
    expect(stock('hygiene')).toBe(45);
    const last = probe.prepare('SELECT detail FROM audit_log WHERE tx_id = ? ORDER BY id DESC LIMIT 1').get(tx.id);
    expect(JSON.parse(last.detail).reason).toMatch(/shutting down/);
  });
});
