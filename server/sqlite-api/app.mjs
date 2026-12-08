// SQLite API — Evacuation Center Kiosk (families, relief pack stock, distributions).
// Talks ONLY to the SQLite file. Mounted under /api/sqlite.
import express from 'express';
import { z } from 'zod';
import { config } from '../shared/config.mjs';
import { createBaseApp, errorHandler, notFoundHandler, send, validate, intParam, ApiError } from '../shared/http.mjs';
import { TxRegistry } from '../shared/tx-registry.mjs';
import { createTxAware, mountTxRoutes } from '../shared/tx-routes.mjs';
import { createSqliteDb, mapSqliteError } from './db.mjs';
import * as repo from './repo.mjs';

const PACK_TYPES = ['food', 'water', 'hygiene', 'medical'];
const text = (min, max) => z.string().trim().min(min).max(max);
const id = z.number().int().positive();

const familyCreate = z.strictObject({
  familyCode: z.string().trim().regex(/^FAM-\d{4,6}$/, 'use the format FAM-0001'),
  headName: text(2, 100),
  members: z.number().int().min(1).max(30),
  barangay: text(2, 100),
});
const familyUpdate = familyCreate.partial().refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const packType = z.enum(PACK_TYPES);
const packCreate = z.strictObject({ packType, label: text(2, 100), quantity: z.number().int().min(0).max(1_000_000) });
const packUpdate = z.strictObject({ label: text(2, 100).optional(), quantity: z.number().int().min(0).max(1_000_000).optional() })
  .refine((o) => Object.keys(o).length > 0, 'provide at least one field');
const distributionCreate = z.strictObject({
  familyId: id,
  packType,
  quantity: z.number().int().min(1).max(20).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').optional(),
});
const injectBody = z.strictObject({ familyId: id.optional(), packType: packType.optional() });

export function createSqliteApi({ file = config.sqlite.file, idleTimeoutMs = config.txIdleTimeoutMs, sweepIntervalMs = 1000 } = {}) {
  const db = createSqliteDb({ file });

  const registry = new TxRegistry({
    name: 'sqlite',
    idleTimeoutMs,
    maxActive: 5, // only one can actually hold the write lock; others are refused at BEGIN
    driver: {
      labels: { begin: 'BEGIN IMMEDIATE', commit: 'COMMIT', rollback: 'ROLLBACK' },
      async begin() {
        const handle = db.openTxHandle(); // its own connection to the database file
        try {
          handle.exec('BEGIN IMMEDIATE'); // takes the write lock now, or fails with SQLITE_BUSY
        } catch (err) {
          handle.close();
          throw err;
        }
        return handle;
      },
      commit: async (h) => h.exec('COMMIT'),
      rollback: async (h) => { if (h.inTransaction) h.exec('ROLLBACK'); },
      release: async (h) => h.close(), // closing also discards any uncommitted transaction
      snapshot: async () => repo.snapshot(db.main()),
      snapshotKeys: repo.snapshotKeys,
    },
    onFinalized: async (view) => {
      repo.writeTxAudit(db.main(), view);
      flushQueuedAudit(); // the write lock is free again: store entries that had to wait
    },
  }).start(sweepIntervalMs);

  // While an interactive transaction holds SQLite's single write lock, audit rows for other
  // (rejected) writes cannot be stored either. They wait here, in memory, until the lock is free.
  const auditQueue = [];
  function flushQueuedAudit() {
    while (auditQueue.length) {
      const e = auditQueue[0];
      try {
        repo.writeAudit(db.main(), e.event, e.outcome, e.detail);
        auditQueue.shift();
      } catch {
        return; // still locked; try again after the next transaction ends
      }
    }
  }
  async function auditDirect(event, outcome, detail) {
    try {
      flushQueuedAudit();
      repo.writeAudit(db.main(), event, outcome, detail);
    } catch (err) {
      if (err.code !== 'SQLITE_BUSY' || auditQueue.length >= 1000) throw err;
      auditQueue.push({ event, outcome, detail: { ...detail, queuedAt: new Date().toISOString() } });
    }
  }

  /** Runs fn in its own short transaction on the main handle. */
  async function autocommit(fn) {
    const main = db.main();
    main.exec('BEGIN IMMEDIATE');
    try {
      const out = await fn(main);
      main.exec('COMMIT');
      return out;
    } catch (err) {
      if (main.inTransaction) main.exec('ROLLBACK');
      throw err;
    }
  }

  const { write, read } = createTxAware({
    registry,
    autocommit,
    auditDirect,
  });
  const committed = (h) => h ?? db.main();

  const r = express.Router();

  // ---------- health & overview ----------
  r.get('/health', (req, res) => {
    try {
      const info = db.ping();
      send(res, {
        service: 'sqlite-api', database: 'SQLite', status: 'up', version: info.version, file: db.file,
        journalMode: db.main().pragma('journal_mode', { simple: true }),
        activeTransactions: registry.active.size, uptimeSeconds: Math.round(process.uptime()),
      });
    } catch (err) {
      throw new ApiError(503, 'DB_UNAVAILABLE', `SQLite database is unavailable (${err.code ?? err.message})`);
    }
  });

  r.get('/overview', async (req, res) => {
    const { result, meta } = await read(req, async (h) => repo.overview(committed(h)));
    send(res, { ...result, activeTransactions: registry.active.size }, { meta });
  });

  // ---------- families ----------
  r.get('/families', async (req, res) => {
    const { result, meta } = await read(req, async (h) => repo.listFamilies(committed(h)));
    send(res, result, { meta });
  });
  r.get('/families/:id', async (req, res) => {
    const fid = intParam(req.params.id);
    const { result, meta } = await read(req, async (h) => repo.getFamily(committed(h), fid));
    send(res, result, { meta });
  });
  r.post('/families', async (req, res) => {
    const body = validate(familyCreate, req.body);
    const { result, meta } = await write(req, 'register family', async (h) => {
      const f = repo.createFamily(h, body);
      return { result: f, summary: `Registered ${f.familyCode} (${f.headName})` };
    });
    send(res, result, { status: 201, meta });
  });
  r.put('/families/:id', async (req, res) => {
    const fid = intParam(req.params.id);
    const body = validate(familyUpdate, req.body);
    const { result, meta } = await write(req, 'update family', async (h) => {
      const f = repo.updateFamily(h, fid, body);
      return { result: f, summary: `Updated ${f.familyCode}` };
    });
    send(res, result, { meta });
  });
  r.delete('/families/:id', async (req, res) => {
    const fid = intParam(req.params.id);
    const { result, meta } = await write(req, 'delete family', async (h) => {
      const f = repo.deleteFamily(h, fid);
      return { result: f, summary: `Deleted ${f.familyCode}` };
    });
    send(res, result, { meta });
  });

  // ---------- pack stock ----------
  r.get('/packs', async (req, res) => {
    const { result, meta } = await read(req, async (h) => repo.listPacks(committed(h)));
    send(res, result, { meta });
  });
  r.post('/packs', async (req, res) => {
    const body = validate(packCreate, req.body);
    const { result, meta } = await write(req, 'add pack type', async (h) => {
      const p = repo.createPack(h, body);
      return { result: p, summary: `Added ${p.packType} packs (${p.quantity})` };
    });
    send(res, result, { status: 201, meta });
  });
  r.put('/packs/:packType', async (req, res) => {
    const type = validate(packType, req.params.packType);
    const body = validate(packUpdate, req.body);
    const { result, meta } = await write(req, 'update pack stock', async (h) => {
      const p = repo.updatePack(h, type, body);
      return { result: p, summary: `${p.packType} stock is now ${p.quantity}` };
    });
    send(res, result, { meta });
  });
  r.delete('/packs/:packType', async (req, res) => {
    const type = validate(packType, req.params.packType);
    const { result, meta } = await write(req, 'delete pack type', async (h) => {
      const p = repo.deletePack(h, type);
      return { result: p, summary: `Removed pack type ${p.packType}` };
    });
    send(res, result, { meta });
  });

  // ---------- distributions (main transaction) ----------
  r.get('/distributions', async (req, res) => {
    const day = req.query.day ? validate(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), req.query.day) : undefined;
    const { result, meta } = await read(req, async (h) => repo.listDistributions(committed(h), { day }));
    send(res, result, { meta });
  });
  r.post('/distributions', async (req, res) => {
    const body = validate(distributionCreate, req.body);
    const { result, meta } = await write(req, 'issue relief pack', async (h) => {
      const d = repo.issuePack(h, body);
      return { result: d, summary: `Issued ${d.quantity} × ${d.packType} pack to ${d.familyCode}` };
    });
    send(res, result, { status: 201, meta });
  });
  r.delete('/distributions/:id', async (req, res) => {
    const did = intParam(req.params.id);
    const { result, meta } = await write(req, 'cancel distribution', async (h) => {
      const d = repo.cancelDistribution(h, did);
      return { result: d, summary: `Cancelled ${d.packType} pack for ${d.familyCode}; stock returned` };
    });
    send(res, result, { meta });
  });

  // ---------- audit trail ----------
  r.get('/audit', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    send(res, repo.listAudit(db.main(), limit));
  });

  // ---------- interactive transactions ----------
  mountTxRoutes(r, registry, {
    insideView: async (h) => repo.snapshot(h),
    committedView: async () => repo.snapshot(db.main()), // separate connection: WAL shows committed data only
    injectFailure: async (tx, body) => {
      const opts = validate(injectBody, body);
      await registry.run(tx, 'failure injection: duplicate distribution', async (h) => {
        const d = repo.duplicateDistribution(h, opts); // UNIQUE constraint rejects this
        return { result: d, summary: 'unexpected success' };
      });
    },
  });

  const app = createBaseApp();
  app.use('/api/sqlite', r);
  app.use(notFoundHandler);
  app.use(errorHandler(mapSqliteError));

  return {
    app,
    registry,
    db,
    async close() {
      await registry.shutdown();
      db.close();
    },
  };
}
