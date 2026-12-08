// MongoDB API — Field Reports (incident documents, dispatches).
// Talks ONLY to MongoDB (replica set rs0). Mounted under /api/mongo.
import express from 'express';
import { z } from 'zod';
import { config } from '../shared/config.mjs';
import { createBaseApp, errorHandler, notFoundHandler, send, validate, ApiError } from '../shared/http.mjs';
import { TxRegistry } from '../shared/tx-registry.mjs';
import { createTxAware, mountTxRoutes } from '../shared/tx-routes.mjs';
import { createMongoDb, mapMongoError, objectId } from './db.mjs';
import { INCIDENT_TYPES, INCIDENT_STATUSES, DISPATCH_STATUSES } from '../../db/mongo/validators.mjs';
import * as repo from './repo.mjs';

const TX_OPTIONS = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };

const text = (min, max) => z.string().trim().min(min).max(max);
const int = (min, max) => z.number().int().min(min).max(max);
const location = z.strictObject({
  barangay: text(1, 100),
  municipality: text(1, 100),
  coordinates: z.strictObject({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
});
const need = z.strictObject({ item: text(1, 100), quantity: int(1, 100_000) });
// `details` is deliberately flexible: each disaster type stores different facts.
const details = z.record(z.string().max(50), z.union([z.string().max(200), z.number(), z.boolean()]));

const incidentCreate = z.strictObject({
  type: z.enum(INCIDENT_TYPES),
  title: text(3, 140),
  location,
  severity: int(1, 5),
  affectedFamilies: int(0, 1_000_000).optional(),
  details: details.optional(),
  needs: z.array(need).max(50).optional(),
});
const incidentUpdate = z.strictObject({
  title: text(3, 140).optional(),
  location: location.optional(),
  severity: int(1, 5).optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  affectedFamilies: int(0, 1_000_000).optional(),
  details: details.optional(),
  needs: z.array(need).max(50).optional(),
}).refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const dispatchCreate = z.strictObject({
  packs: int(1, 5000),
  vehicle: text(1, 60),
  team: text(1, 60),
  notes: z.string().trim().max(300).optional(),
});
const dispatchUpdate = z.strictObject({
  status: z.enum(DISPATCH_STATUSES).optional(),
  notes: z.string().trim().max(300).optional(),
}).refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const injectBody = z.strictObject({ incidentId: z.string().optional() });

export function createMongoApi({ uri, dbName, serverSelectionTimeoutMS, idleTimeoutMs = config.txIdleTimeoutMs, sweepIntervalMs = 1000 } = {}) {
  const mongo = createMongoDb({ uri, dbName, serverSelectionTimeoutMS });
  const { client, db } = mongo;

  const registry = new TxRegistry({
    name: 'mongo',
    idleTimeoutMs,
    // MongoDB aborts transactions older than 60 s (transactionLifetimeLimitSeconds);
    // end them ourselves first so the user gets a clear "expired" status.
    maxLifetimeMs: 55_000,
    maxActive: 20,
    driver: {
      labels: { begin: 'session.startTransaction()', commit: 'session.commitTransaction()', rollback: 'session.abortTransaction()' },
      async begin() {
        const session = client.startSession(); // one ClientSession per transaction
        session.startTransaction(TX_OPTIONS);
        return session;
      },
      commit: (session) => session.commitTransaction(),
      rollback: async (session) => { if (session.inTransaction()) await session.abortTransaction(); },
      release: (session) => session.endSession(), // ending a session also aborts an open transaction
      snapshot: () => repo.snapshot(db, null),
      snapshotKeys: repo.snapshotKeys,
    },
    onFinalized: (view) => repo.writeTxAudit(db, view),
  }).start(sweepIntervalMs);

  /** Runs fn in its own short transaction (used when the request is not part of an interactive one). */
  async function autocommit(fn) {
    const session = client.startSession();
    try {
      session.startTransaction(TX_OPTIONS);
      const out = await fn(session);
      await session.commitTransaction();
      return out;
    } catch (err) {
      if (session.inTransaction()) await session.abortTransaction().catch(() => {});
      throw err;
    } finally {
      await session.endSession();
    }
  }

  const { write, read } = createTxAware({
    registry,
    autocommit,
    auditDirect: (event, outcome, detail) => repo.writeAudit(db, event, outcome, detail),
  });

  const r = express.Router();

  // ---------- health & overview ----------
  r.get('/health', async (req, res) => {
    try {
      const info = await mongo.ping();
      send(res, {
        service: 'mongo-api', database: 'MongoDB', status: 'up', version: info.version,
        replicaSet: info.replicaSet, member: info.member, dbName: mongo.dbName,
        transactionsSupported: Boolean(info.replicaSet),
        activeTransactions: registry.active.size, uptimeSeconds: Math.round(process.uptime()),
      });
    } catch (err) {
      throw new ApiError(503, 'DB_UNAVAILABLE', `MongoDB is unavailable (${err.name ?? err.message})`);
    }
  });

  r.get('/overview', async (req, res) => {
    const { result, meta } = await read(req, (session) => repo.overview(db, session));
    send(res, { ...result, activeTransactions: registry.active.size }, { meta });
  });

  // ---------- incidents ----------
  r.get('/incidents', async (req, res) => {
    const status = req.query.status ? validate(z.enum(INCIDENT_STATUSES), req.query.status) : undefined;
    const type = req.query.type ? validate(z.enum(INCIDENT_TYPES), req.query.type) : undefined;
    const { result, meta } = await read(req, (session) => repo.listIncidents(db, session, { status, type }));
    send(res, result, { meta });
  });
  r.get('/incidents/:id', async (req, res) => {
    const iid = objectId(req.params.id);
    const { result, meta } = await read(req, (session) => repo.getIncident(db, session, iid));
    send(res, result, { meta });
  });
  r.post('/incidents', async (req, res) => {
    const body = validate(incidentCreate, req.body);
    const { result, meta } = await write(req, 'report incident', async (session) => {
      const doc = await repo.createIncident(db, session, body);
      return { result: doc, summary: `Reported ${doc.type}: ${doc.title}` };
    });
    send(res, result, { status: 201, meta });
  });
  r.put('/incidents/:id', async (req, res) => {
    const iid = objectId(req.params.id);
    const body = validate(incidentUpdate, req.body);
    const { result, meta } = await write(req, 'update incident', async (session) => {
      const doc = await repo.updateIncident(db, session, iid, body);
      return { result: doc, summary: `Updated "${doc.title}" (${Object.keys(body).join(', ')})` };
    });
    send(res, result, { meta });
  });
  r.delete('/incidents/:id', async (req, res) => {
    const iid = objectId(req.params.id);
    const { result, meta } = await write(req, 'delete incident', async (session) => {
      const doc = await repo.deleteIncident(db, session, iid);
      return { result: doc, summary: `Deleted "${doc.title}"` };
    });
    send(res, result, { meta });
  });

  // ---------- approve & dispatch (main transaction) ----------
  r.post('/incidents/:id/dispatch', async (req, res) => {
    const iid = objectId(req.params.id);
    const body = validate(dispatchCreate, req.body);
    const { result, meta } = await write(req, 'approve and dispatch', async (session) => {
      const d = await repo.dispatchIncident(db, session, iid, body);
      return { result: d, summary: `Dispatched ${d.packs} packs via ${d.vehicle} (${d.team})` };
    });
    send(res, result, { status: 201, meta });
  });

  // ---------- dispatches ----------
  r.get('/dispatches', async (req, res) => {
    const incidentId = req.query.incidentId ? objectId(req.query.incidentId, 'incidentId') : undefined;
    const { result, meta } = await read(req, (session) => repo.listDispatches(db, session, { incidentId }));
    send(res, result, { meta });
  });
  r.put('/dispatches/:id', async (req, res) => {
    const did = objectId(req.params.id);
    const body = validate(dispatchUpdate, req.body);
    const { result, meta } = await write(req, 'update dispatch', async (session) => {
      const d = await repo.updateDispatch(db, session, did, body);
      return { result: d, summary: `Dispatch ${did} → ${d.status}` };
    });
    send(res, result, { meta });
  });
  r.delete('/dispatches/:id', async (req, res) => {
    const did = objectId(req.params.id);
    const { result, meta } = await write(req, 'delete dispatch', async (session) => {
      const d = await repo.deleteDispatch(db, session, did);
      return { result: d, summary: `Deleted dispatch ${did}` };
    });
    send(res, result, { meta });
  });

  // ---------- audit trail ----------
  r.get('/audit', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    send(res, await repo.listAudit(db, limit));
  });

  // ---------- interactive transactions ----------
  mountTxRoutes(r, registry, {
    insideView: (session) => repo.snapshot(db, session),
    committedView: () => repo.snapshot(db, null), // no session: committed data only
    injectFailure: async (tx, body) => {
      const opts = validate(injectBody, body);
      const incidentId = opts.incidentId ? objectId(opts.incidentId, 'incidentId') : undefined;
      await registry.run(tx, 'failure injection: invalid dispatch', async (session) => {
        await repo.invalidDispatch(db, session, { incidentId }); // validator rejects packs = -5
        return { result: null, summary: 'unexpected success' };
      });
    },
  });

  const app = createBaseApp();
  app.use('/api/mongo', r);
  app.use(notFoundHandler);
  app.use(errorHandler(mapMongoError));

  return {
    app,
    registry,
    mongo,
    async close() {
      await registry.shutdown();
      await mongo.close();
    },
  };
}
