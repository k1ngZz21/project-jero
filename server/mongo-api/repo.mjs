// MongoDB data access. Every function takes the database and an optional `session`:
// with a session in a transaction, reads see pending changes and writes stay pending.
import { ApiError } from '../shared/http.mjs';

const opts = (session) => (session ? { session } : {});

// ---------- incidents ----------

export async function listIncidents(db, session, { status, type } = {}) {
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  const incidents = await db.collection('incidents').find(filter, opts(session)).sort({ reportedAt: -1 }).toArray();
  const counts = await db.collection('dispatches')
    .aggregate([{ $group: { _id: '$incidentId', n: { $sum: 1 }, packs: { $sum: '$packs' } } }], opts(session)).toArray();
  const byId = new Map(counts.map((c) => [String(c._id), c]));
  return incidents.map((i) => ({ ...i, dispatchCount: byId.get(String(i._id))?.n ?? 0, packsDispatched: byId.get(String(i._id))?.packs ?? 0 }));
}

export async function getIncident(db, session, id) {
  const doc = await db.collection('incidents').findOne({ _id: id }, opts(session));
  if (!doc) throw new ApiError(404, 'NOT_FOUND', `Incident ${id} not found`);
  return doc;
}

export async function createIncident(db, session, input, by = 'ReliefNet operator') {
  const now = new Date();
  const doc = {
    type: input.type,
    title: input.title,
    location: input.location,
    severity: input.severity,
    status: 'reported',
    affectedFamilies: input.affectedFamilies ?? 0,
    details: input.details ?? {},
    needs: input.needs ?? [],
    timeline: [{ at: now, action: 'reported', by }],
    reportedAt: now,
  };
  const r = await db.collection('incidents').insertOne(doc, opts(session));
  return { _id: r.insertedId, ...doc };
}

export async function updateIncident(db, session, id, fields) {
  const r = await db.collection('incidents').findOneAndUpdate(
    { _id: id },
    { $set: fields, $push: { timeline: { at: new Date(), action: 'updated', by: 'ReliefNet operator', note: `fields: ${Object.keys(fields).join(', ')}` } } },
    { ...opts(session), returnDocument: 'after' });
  if (!r) throw new ApiError(404, 'NOT_FOUND', `Incident ${id} not found`);
  return r;
}

export async function deleteIncident(db, session, id) {
  const doc = await getIncident(db, session, id);
  const linked = await db.collection('dispatches').countDocuments({ incidentId: id }, opts(session));
  if (linked > 0) throw new ApiError(409, 'HAS_DISPATCHES', `Incident has ${linked} dispatch(es); delete them first`);
  await db.collection('incidents').deleteOne({ _id: id }, opts(session));
  return doc;
}

// ---------- dispatches ----------

export async function listDispatches(db, session, { incidentId } = {}) {
  return db.collection('dispatches').find(incidentId ? { incidentId } : {}, opts(session)).sort({ dispatchedAt: -1 }).toArray();
}

async function getDispatch(db, session, id) {
  const doc = await db.collection('dispatches').findOne({ _id: id }, opts(session));
  if (!doc) throw new ApiError(404, 'NOT_FOUND', `Dispatch ${id} not found`);
  return doc;
}

/**
 * Approve-and-dispatch (the main transaction). Two documents in two collections:
 *   1. incidents:  status -> "dispatched" and a new timeline entry
 *   2. dispatches: insert the dispatch document ($jsonSchema validator checks it)
 */
export async function dispatchIncident(db, session, id, { packs, vehicle, team, notes }) {
  const now = new Date();
  const upd = await db.collection('incidents').updateOne(
    { _id: id, status: { $in: ['reported', 'approved'] } },
    { $set: { status: 'dispatched' }, $push: { timeline: { at: now, action: 'dispatched', by: team, note: `${packs} packs via ${vehicle}` } } },
    opts(session));
  if (upd.matchedCount === 0) {
    const doc = await getIncident(db, session, id); // 404 if it does not exist
    throw new ApiError(409, 'INVALID_STATUS', `Incident is "${doc.status}"; only reported or approved incidents can be dispatched`);
  }
  const dispatch = { incidentId: id, packs, vehicle, team, status: 'en_route', dispatchedAt: now, ...(notes ? { notes } : {}) };
  const r = await db.collection('dispatches').insertOne(dispatch, opts(session));
  return { _id: r.insertedId, ...dispatch };
}

export async function updateDispatch(db, session, id, fields) {
  const r = await db.collection('dispatches').findOneAndUpdate({ _id: id }, { $set: fields }, { ...opts(session), returnDocument: 'after' });
  if (!r) throw new ApiError(404, 'NOT_FOUND', `Dispatch ${id} not found`);
  return r;
}

export async function deleteDispatch(db, session, id) {
  const doc = await getDispatch(db, session, id);
  await db.collection('dispatches').deleteOne({ _id: id }, opts(session));
  return doc;
}

/**
 * Failure demo: the incident update succeeds, then a dispatch with packs = -5 is inserted.
 * MongoDB's $jsonSchema validator (packs minimum 1) rejects it with code 121.
 */
export async function invalidDispatch(db, session, { incidentId } = {}) {
  const target = incidentId
    ? await getIncident(db, session, incidentId)
    : (await db.collection('incidents').findOne({ status: { $in: ['reported', 'approved'] } }, opts(session)))
      ?? (await db.collection('incidents').findOne({}, opts(session)));
  if (!target) throw new ApiError(409, 'NO_INCIDENTS', 'There is no incident to use for the failure demo');
  await db.collection('incidents').updateOne(
    { _id: target._id },
    { $set: { status: 'dispatched' }, $push: { timeline: { at: new Date(), action: 'dispatched', by: 'failure injection' } } },
    opts(session));
  await db.collection('dispatches').insertOne(
    { incidentId: target._id, packs: -5, vehicle: 'Truck 7', team: 'Failure demo', status: 'en_route', dispatchedAt: new Date() },
    opts(session));
}

// ---------- overview, snapshot, audit ----------

export async function overview(db, session) {
  // Sequential on purpose: operations on one session inside a transaction must not overlap.
  const agg = (coll, pipeline) => db.collection(coll).aggregate(pipeline, opts(session)).toArray();
  const byStatus = await agg('incidents', [{ $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
  const byType = await agg('incidents', [{ $group: { _id: '$type', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
  const totals = await agg('incidents', [{ $group: { _id: null, incidents: { $sum: 1 }, affectedFamilies: { $sum: '$affectedFamilies' } } }]);
  const dispatchTotals = await agg('dispatches', [{ $group: { _id: null, dispatches: { $sum: 1 }, packs: { $sum: '$packs' } } }]);
  return {
    counts: {
      incidents: totals[0]?.incidents ?? 0,
      affectedFamilies: totals[0]?.affectedFamilies ?? 0,
      dispatches: dispatchTotals[0]?.dispatches ?? 0,
      packsDispatched: dispatchTotals[0]?.packs ?? 0,
    },
    byStatus: byStatus.map((s) => ({ status: s._id, count: s.count })),
    byType: byType.map((t) => ({ type: t._id, count: t.count })),
  };
}

export async function snapshot(db, session) {
  const incidents = await db.collection('incidents')
    .find({}, { ...opts(session), projection: { title: 1, type: 1, status: 1, timeline: 1 } }).sort({ _id: 1 }).toArray();
  const dispatches = await db.collection('dispatches').find({}, opts(session)).sort({ _id: 1 }).toArray();
  return {
    incidents: incidents.map((i) => ({ id: String(i._id), title: i.title, type: i.type, status: i.status, timelineEntries: i.timeline.length })),
    dispatches: dispatches.map((d) => ({ id: String(d._id), incidentId: String(d.incidentId), packs: d.packs, vehicle: d.vehicle, status: d.status })),
  };
}

export const snapshotKeys = {
  incidents: (r) => r.id,
  dispatches: (r) => r.id,
};

const OUTCOME_BY_ENTRY = { BEGIN: 'ok', COMMIT: 'committed', ROLLBACK: 'rolled_back', EXPIRED: 'expired' };

export async function writeTxAudit(db, view) {
  const finalOutcome = view.status === 'committed' ? 'committed' : view.status === 'expired' ? 'expired' : 'rolled_back';
  const docs = view.timeline.map((e) => ({
    txId: view.txId,
    event: e.type === 'OPERATION' ? e.operation : e.type,
    outcome: e.type === 'OPERATION' ? (e.status === 'failed' ? 'error' : finalOutcome) : OUTCOME_BY_ENTRY[e.type],
    detail: JSON.parse(JSON.stringify({ summary: e.summary, statement: e.statement, reason: e.reason, error: e.error })),
    createdAt: new Date(e.at),
  }));
  if (docs.length) await db.collection('audit_log').insertMany(docs, { ordered: true }); // no session: outside the transaction
}

export async function writeAudit(db, event, outcome, detail) {
  await db.collection('audit_log').insertOne({ txId: null, event, outcome, detail: JSON.parse(JSON.stringify(detail ?? {})), createdAt: new Date() });
}

export async function listAudit(db, limit = 100) {
  return db.collection('audit_log').find({}).sort({ _id: -1 }).limit(limit).toArray();
}
