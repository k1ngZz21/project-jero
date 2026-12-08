// Proves that each failure demonstration is enforced by the DATABASE itself and
// that the surrounding transaction rolls back completely. Runs against the TEST
// databases only and leaves no trace (every transaction ends in ROLLBACK/ABORT).
//
//   node scripts/check-constraints.mjs
process.env.RELIEFNET_ENV = 'test';

const { config } = await import('../server/shared/config.mjs');
const { default: mysql } = await import('mysql2/promise');
const { default: Database } = await import('better-sqlite3');
const { MongoClient, Int32 } = await import('mongodb');

const results = [];
const record = (name, ok, info) => results.push({ name, ok, info });

// ---- MySQL: over-transfer violates CHECK (quantity >= 0) ----
{
  const conn = await mysql.createConnection(config.mysql.connectionOptions());
  const stockOf = async (code) => {
    const [[row]] = await conn.query(
      `SELECT i.quantity FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
       JOIN relief_items r ON r.id = i.item_id WHERE w.code = ? AND r.sku = 'RICE-5KG'`, [code]);
    return row.quantity;
  };
  try {
    const before = { tac: await stockOf('WH-TAC'), ceb: await stockOf('WH-CEB') };
    await conn.beginTransaction();
    // step 1 succeeds (destination gets stock) ...
    await conn.query(`UPDATE inventory SET quantity = quantity + 999 WHERE warehouse_id = (SELECT id FROM warehouses WHERE code='WH-CEB') AND item_id = (SELECT id FROM relief_items WHERE sku='RICE-5KG')`);
    let error;
    try {
      // ... step 2 fails: WH-TAC only has 150 sacks
      await conn.query(`UPDATE inventory SET quantity = quantity - 999 WHERE warehouse_id = (SELECT id FROM warehouses WHERE code='WH-TAC') AND item_id = (SELECT id FROM relief_items WHERE sku='RICE-5KG')`);
    } catch (e) { error = e; }
    await conn.rollback();
    const after = { tac: await stockOf('WH-TAC'), ceb: await stockOf('WH-CEB') };
    const unchanged = before.tac === after.tac && before.ceb === after.ceb;
    record('MySQL over-transfer', error?.code === 'ER_CHECK_CONSTRAINT_VIOLATED' && unchanged,
      `${error?.code}: "${error?.sqlMessage}"; after ROLLBACK WH-TAC=${after.tac} (was ${before.tac}), WH-CEB=${after.ceb} (was ${before.ceb})`);
  } finally { await conn.end(); }
}

// ---- SQLite: duplicate distribution violates UNIQUE(family_id, pack_type, day) ----
{
  const db = new Database(config.sqlite.file, { fileMustExist: true });
  db.pragma('foreign_keys = ON');
  try {
    const stock = () => db.prepare("SELECT quantity FROM pack_stock WHERE pack_type='food'").get().quantity;
    const before = stock();
    db.exec('BEGIN IMMEDIATE');
    db.prepare("UPDATE pack_stock SET quantity = quantity - 1 WHERE pack_type='food'").run();
    let error;
    try {
      // FAM-0001 already received a food pack today (seed data)
      db.prepare(`INSERT INTO distributions (family_id, pack_type, quantity, day)
                  SELECT id, 'food', 1, strftime('%Y-%m-%d','now') FROM families WHERE family_code='FAM-0001'`).run();
    } catch (e) { error = e; }
    db.exec('ROLLBACK');
    const after = stock();
    record('SQLite duplicate distribution', error?.code === 'SQLITE_CONSTRAINT_UNIQUE' && before === after,
      `${error?.code}: "${error?.message}"; food stock after ROLLBACK=${after} (was ${before})`);
  } finally { db.close(); }
}

// ---- MongoDB: invalid dispatch violates $jsonSchema (packs < 1) ----
{
  const client = new MongoClient(config.mongo.uri);
  await client.connect();
  const db = client.db(config.mongo.database);
  const session = client.startSession();
  try {
    const incident = await db.collection('incidents').findOne({ status: 'reported' });
    const dispatchesBefore = await db.collection('dispatches').countDocuments();
    let error;
    session.startTransaction();
    try {
      await db.collection('incidents').updateOne({ _id: incident._id },
        { $set: { status: 'dispatched' }, $push: { timeline: { at: new Date(), action: 'dispatched', by: 'constraint-check' } } }, { session });
      await db.collection('dispatches').insertOne({ incidentId: incident._id, packs: new Int32(-5), vehicle: 'Truck 7',
        team: 'Alpha', status: 'en_route', dispatchedAt: new Date() }, { session });
    } catch (e) { error = e; }
    if (session.inTransaction()) await session.abortTransaction();
    const after = await db.collection('incidents').findOne({ _id: incident._id });
    const dispatchesAfter = await db.collection('dispatches').countDocuments();
    const unchanged = after.status === incident.status && after.timeline.length === incident.timeline.length && dispatchesAfter === dispatchesBefore;
    record('MongoDB invalid dispatch', error?.code === 121 && unchanged,
      `code ${error?.code} ${error?.codeName}: "${error?.errmsg}"; after ABORT incident.status=${after.status}, timeline=${after.timeline.length}, dispatches=${dispatchesAfter}`);
  } finally {
    await session.endSession();
    await client.close();
  }
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.info}`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
