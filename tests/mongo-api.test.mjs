// Integration tests for the MongoDB API against the real replica set rs0, TEST database (reliefnet_test).
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createMongoApi } from '../server/mongo-api/app.mjs';
import { resetMongoTestData } from '../server/mongo-api/test-reset.mjs';

const BASE = '/api/mongo';
let api;
let http;
let db;

const incident = (type) => db.collection('incidents').findOne({ type });
const dispatchCount = () => db.collection('dispatches').countDocuments();

async function begin(h = http) {
  const res = await h.post(`${BASE}/tx/begin`).expect(201);
  return { id: res.body.data.txId, token: res.body.data.txToken };
}
const txh = (tx) => ({ 'X-Tx-Id': tx.id, 'X-Tx-Token': tx.token });
const dispatchBody = { packs: 86, vehicle: 'Truck 3', team: 'Team Bravo' };

beforeAll(() => {
  api = createMongoApi();
  http = request(api.app);
  db = api.mongo.db;
  expect(db.databaseName).toBe('reliefnet_test'); // never the development database
});

beforeEach(async () => {
  await resetMongoTestData(db);
});

afterAll(async () => {
  await api?.close();
});

describe('health and availability', () => {
  it('reports MongoDB 7 on replica set rs0 with transactions supported', async () => {
    const res = await http.get(`${BASE}/health`).expect(200);
    expect(res.body.data).toMatchObject({ service: 'mongo-api', status: 'up', replicaSet: 'rs0', member: 'PRIMARY', transactionsSupported: true, dbName: 'reliefnet_test' });
    expect(res.body.data.version).toMatch(/^7\./);
  });

  it('returns 503 when MongoDB cannot be reached', async () => {
    const down = createMongoApi({ uri: 'mongodb://127.0.0.1:1/?directConnection=true', serverSelectionTimeoutMS: 500 });
    try {
      expect((await request(down.app).get(`${BASE}/health`).expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
      expect((await request(down.app).get(`${BASE}/incidents`).expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
    } finally {
      await down.close();
    }
  });
});

describe('CRUD on documents', () => {
  it('inserts, reads, updates and deletes an incident with ObjectId identifiers', async () => {
    const c = await http.post(`${BASE}/incidents`).send({
      type: 'earthquake', title: 'Magnitude 5.8 tremor damages school', severity: 3,
      location: { barangay: 'Brgy. Poblacion', municipality: 'Bogo City' },
      details: { magnitude: 5.8, aftershocks: true }, needs: [{ item: 'Tarpaulin, 4 x 6 m', quantity: 40 }],
    }).expect(201);
    const id = c.body.data._id;
    expect(id).toMatch(/^[a-f0-9]{24}$/);
    expect(c.body.data.details).toEqual({ magnitude: 5.8, aftershocks: true });
    const u = await http.put(`${BASE}/incidents/${id}`).send({ severity: 4, affectedFamilies: 30 }).expect(200);
    expect(u.body.data).toMatchObject({ severity: 4, affectedFamilies: 30 });
    expect(u.body.data.timeline.at(-1).action).toBe('updated');
    await http.delete(`${BASE}/incidents/${id}`).expect(200);
    await http.get(`${BASE}/incidents/${id}`).expect(404);
  });

  it('stores different shapes of `details` per disaster type', async () => {
    const list = (await http.get(`${BASE}/incidents`).expect(200)).body.data;
    expect(list.find((i) => i.type === 'flood').details).toHaveProperty('waterLevelCm');
    expect(list.find((i) => i.type === 'fire').details).toHaveProperty('housesBurned');
  });

  it('lists, filters and summarises', async () => {
    expect((await http.get(`${BASE}/incidents?status=reported`).expect(200)).body.data).toHaveLength(2);
    expect((await http.get(`${BASE}/overview`).expect(200)).body.data.counts.incidents).toBe(3);
    await http.get(`${BASE}/dispatches`).expect(200);
    await http.get(`${BASE}/audit`).expect(200);
  });

  it('validates input, ObjectIds and unknown fields', async () => {
    const bad = await http.post(`${BASE}/incidents`).send({ type: 'meteor', title: 'x', severity: 9 }).expect(400);
    expect(bad.body.error.details.map((d) => d.path)).toEqual(expect.arrayContaining(['type', 'title', 'severity', 'location']));
    await http.get(`${BASE}/incidents/not-an-id`).expect(400);
    await http.get(`${BASE}/incidents/000000000000000000000000`).expect(404);
    const f = await incident('fire');
    await http.put(`${BASE}/incidents/${f._id}`).send({ _id: 'x' }).expect(400);
    await http.post(`${BASE}/incidents/${f._id}/dispatch`).send({ ...dispatchBody, packs: -5 }).expect(400); // API-level check
  });

  it('updates and deletes dispatches; refuses to delete an incident that has dispatches', async () => {
    const f = await incident('fire');
    const d = await http.post(`${BASE}/incidents/${f._id}/dispatch`).send(dispatchBody).expect(201);
    expect((await http.delete(`${BASE}/incidents/${f._id}`).expect(409)).body.error.code).toBe('HAS_DISPATCHES');
    expect((await http.put(`${BASE}/dispatches/${d.body.data._id}`).send({ status: 'delivered' }).expect(200)).body.data.status).toBe('delivered');
    await http.delete(`${BASE}/dispatches/${d.body.data._id}`).expect(200);
    expect(await dispatchCount()).toBe(0);
  });
});

describe('approve & dispatch without an interactive transaction', () => {
  it('updates the incident and inserts the dispatch together', async () => {
    const f = await incident('flood');
    const res = await http.post(`${BASE}/incidents/${f._id}/dispatch`).send(dispatchBody).expect(201);
    expect(res.body.meta).toMatchObject({ pending: false, committed: true });
    const after = await incident('flood');
    expect(after.status).toBe('dispatched');
    expect(after.timeline).toHaveLength(2);
    expect(await dispatchCount()).toBe(1);
  });

  it('refuses to dispatch an incident twice, leaving no partial dispatch', async () => {
    const f = await incident('flood');
    await http.post(`${BASE}/incidents/${f._id}/dispatch`).send(dispatchBody).expect(201);
    const again = await http.post(`${BASE}/incidents/${f._id}/dispatch`).send(dispatchBody).expect(409);
    expect(again.body.error.code).toBe('INVALID_STATUS');
    expect(await dispatchCount()).toBe(1);
  });
});

describe('interactive transaction: COMMIT', () => {
  it('both documents stay pending (invisible) until commitTransaction()', async () => {
    const f = await incident('flood');
    const tx = await begin();
    const res = await http.post(`${BASE}/incidents/${f._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
    expect(res.body.meta).toMatchObject({ pending: true, txId: tx.id });

    expect((await incident('flood')).status).toBe('reported');
    expect(await dispatchCount()).toBe(0);

    const lens = await http.get(`${BASE}/tx/${tx.id}/lens`).set('X-Tx-Token', tx.token).expect(200);
    const st = (s) => s.incidents.find((i) => i.id === String(f._id)).status;
    expect(st(lens.body.data.inside)).toBe('dispatched');
    expect(lens.body.data.inside.dispatches).toHaveLength(1);
    expect(st(lens.body.data.committed)).toBe('reported');
    expect(lens.body.data.committed.dispatches).toHaveLength(0);

    const done = await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    expect(done.body.data.status).toBe('committed');
    expect(done.body.data.diff.dispatches.added).toHaveLength(1);
    expect(done.body.data.diff.incidents.changed).toHaveLength(1);
    expect((await incident('flood')).status).toBe('dispatched');
    expect(await dispatchCount()).toBe(1);

    const audit = await db.collection('audit_log').find({ txId: tx.id }).sort({ _id: 1 }).toArray();
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'committed', 'committed']);
  });
});

describe('interactive transaction: ABORT', () => {
  it('abortTransaction() discards inserted and updated documents', async () => {
    const tx = await begin();
    const c = await http.post(`${BASE}/incidents`).set(txh(tx)).send({
      type: 'typhoon', title: 'Typhoon damage in coastal barangays', severity: 5,
      location: { barangay: 'Brgy. Baybay', municipality: 'Guiuan' }, details: { signalNo: 4 },
    }).expect(201);
    await http.post(`${BASE}/incidents/${c.body.data._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
    const res = await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
    expect(res.body.data.status).toBe('rolled_back');
    expect(res.body.data.diff.incidents.unchanged).toBe(true);
    expect(await db.collection('incidents').countDocuments()).toBe(3);
    expect(await dispatchCount()).toBe(0);
  });
});

describe('failure injection', () => {
  it('a $jsonSchema violation aborts the whole transaction, including earlier successful steps', async () => {
    const fire = await incident('fire');
    const flood = await incident('flood');
    const tx = await begin();
    await http.post(`${BASE}/incidents/${fire._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
    const res = await http.post(`${BASE}/tx/${tx.id}/inject-failure`).set('X-Tx-Token', tx.token)
      .send({ incidentId: String(flood._id) }).expect(422);
    expect(res.body.error.code).toBe('DOCUMENT_VALIDATION_FAILED');
    expect(JSON.stringify(res.body.error.details.rulesNotSatisfied)).toMatch(/packs/);
    expect(res.body.transaction).toMatchObject({ txId: tx.id, status: 'rolled_back', autoRolledBack: true });

    const fireAfter = await incident('fire');
    const floodAfter = await incident('flood');
    expect(fireAfter.status).toBe('reported');
    expect(fireAfter.timeline).toHaveLength(fire.timeline.length);
    expect(floodAfter.status).toBe('reported');
    expect(floodAfter.timeline).toHaveLength(flood.timeline.length);
    expect(await dispatchCount()).toBe(0);

    await http.post(`${BASE}/incidents/${fire._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(409);
    const audit = await db.collection('audit_log').find({ txId: tx.id }).sort({ _id: 1 }).toArray();
    expect(audit.map((a) => a.outcome)).toEqual(['ok', 'rolled_back', 'error', 'rolled_back']);
  });
});

describe('concurrency, ownership and lifecycle', () => {
  it('a conflicting write from another client fails with 409 WRITE_CONFLICT', async () => {
    const f = await incident('fire');
    const tx = await begin();
    await http.post(`${BASE}/incidents/${f._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
    const other = await http.put(`${BASE}/incidents/${f._id}`).send({ severity: 5 }).expect(409);
    expect(other.body.error.code).toBe('WRITE_CONFLICT');
    await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', tx.token).expect(200);
    expect((await incident('fire')).severity).toBe(3);
  });

  it('rejects wrong or missing tokens', async () => {
    const tx = await begin();
    await http.post(`${BASE}/tx/${tx.id}/commit`).set('X-Tx-Token', 'nope').expect(403);
    await http.get(`${BASE}/tx/${tx.id}`).expect(401);
    const f = await incident('fire');
    await http.post(`${BASE}/incidents/${f._id}/dispatch`).set({ 'X-Tx-Id': tx.id, 'X-Tx-Token': 'nope' }).send(dispatchBody).expect(403);
    await http.post(`${BASE}/tx/${tx.id}/rollback`).set('X-Tx-Token', tx.token).expect(200);
  });

  it('rolls back an idle transaction after the timeout', async () => {
    const quick = createMongoApi({ idleTimeoutMs: 300, sweepIntervalMs: 100 });
    try {
      const h = request(quick.app);
      const f = await incident('flood');
      const tx = await begin(h);
      await h.post(`${BASE}/incidents/${f._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
      await new Promise((r) => setTimeout(r, 900));
      expect((await h.get(`${BASE}/tx/${tx.id}`).set('X-Tx-Token', tx.token).expect(200)).body.data.status).toBe('expired');
      expect((await incident('flood')).status).toBe('reported');
      expect(await dispatchCount()).toBe(0);
    } finally {
      await quick.close();
    }
  });

  it('caps transaction lifetime below MongoDB\'s 60 s limit', () => {
    expect(api.registry.maxLifetimeMs).toBeLessThan(60_000);
  });

  it('aborts open transactions on shutdown', async () => {
    const temp = createMongoApi();
    const h = request(temp.app);
    const f = await incident('fire');
    const tx = await begin(h);
    await h.post(`${BASE}/incidents/${f._id}/dispatch`).set(txh(tx)).send(dispatchBody).expect(201);
    await temp.close();
    expect((await incident('fire')).status).toBe('reported');
    expect(await dispatchCount()).toBe(0);
    const last = await db.collection('audit_log').find({ txId: tx.id }).sort({ _id: -1 }).limit(1).next();
    expect(last.detail.reason).toMatch(/shutting down/);
  });
});
