// SQLite data access (synchronous, better-sqlite3). Every function takes `db`:
// the main handle (committed data) or a transaction's own handle (sees pending changes).
import { ApiError } from '../shared/http.mjs';

export const today = () => new Date().toISOString().slice(0, 10); // UTC date, same as SQLite 'now'

const FAMILY_COLS = { familyCode: 'family_code', headName: 'head_name', members: 'members', barangay: 'barangay' };
const PACK_COLS = { label: 'label', quantity: 'quantity' };

function setClause(fields, columns) {
  const keys = Object.keys(fields).filter((k) => columns[k]);
  return { sql: keys.map((k) => `${columns[k]} = @${k}`).join(', '), params: Object.fromEntries(keys.map((k) => [k, fields[k]])) };
}

// ---------- families ----------

export function listFamilies(db) {
  return db.prepare(
    `SELECT f.id, f.family_code AS familyCode, f.head_name AS headName, f.members, f.barangay, f.created_at AS createdAt,
            (SELECT COUNT(*) FROM distributions d WHERE d.family_id = f.id AND d.day = ?) AS packsToday,
            (SELECT COUNT(*) FROM distributions d WHERE d.family_id = f.id) AS packsTotal
       FROM families f ORDER BY f.family_code`).all(today());
}

export function getFamily(db, id) {
  const row = db.prepare(
    'SELECT id, family_code AS familyCode, head_name AS headName, members, barangay, created_at AS createdAt FROM families WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', `Family ${id} not found`);
  return row;
}

export function createFamily(db, f) {
  const r = db.prepare('INSERT INTO families (family_code, head_name, members, barangay) VALUES (@familyCode, @headName, @members, @barangay)').run(f);
  return getFamily(db, r.lastInsertRowid);
}

export function updateFamily(db, id, fields) {
  const { sql, params } = setClause(fields, FAMILY_COLS);
  const r = db.prepare(`UPDATE families SET ${sql} WHERE id = @id`).run({ ...params, id });
  if (r.changes === 0) throw new ApiError(404, 'NOT_FOUND', `Family ${id} not found`);
  return getFamily(db, id);
}

export function deleteFamily(db, id) {
  const existing = getFamily(db, id);
  db.prepare('DELETE FROM families WHERE id = ?').run(id); // FK RESTRICT if the family received packs
  return existing;
}

// ---------- pack stock ----------

export function listPacks(db) {
  return db.prepare('SELECT pack_type AS packType, label, quantity, updated_at AS updatedAt FROM pack_stock ORDER BY pack_type').all();
}

export function getPack(db, packType) {
  const row = db.prepare('SELECT pack_type AS packType, label, quantity, updated_at AS updatedAt FROM pack_stock WHERE pack_type = ?').get(packType);
  if (!row) throw new ApiError(404, 'NOT_FOUND', `Pack type "${packType}" not found`);
  return row;
}

export function createPack(db, p) {
  db.prepare('INSERT INTO pack_stock (pack_type, label, quantity) VALUES (@packType, @label, @quantity)').run(p);
  return getPack(db, p.packType);
}

export function updatePack(db, packType, fields) {
  const { sql, params } = setClause(fields, PACK_COLS);
  const r = db.prepare(`UPDATE pack_stock SET ${sql}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE pack_type = @packType`)
    .run({ ...params, packType });
  if (r.changes === 0) throw new ApiError(404, 'NOT_FOUND', `Pack type "${packType}" not found`);
  return getPack(db, packType);
}

export function deletePack(db, packType) {
  const existing = getPack(db, packType);
  db.prepare('DELETE FROM pack_stock WHERE pack_type = ?').run(packType);
  return existing;
}

// ---------- distributions (the main transaction) ----------

export function listDistributions(db, { day, limit = 100 } = {}) {
  return db.prepare(
    `SELECT d.id, d.family_id AS familyId, f.family_code AS familyCode, f.head_name AS headName,
            d.pack_type AS packType, d.quantity, d.day, d.issued_at AS issuedAt
       FROM distributions d JOIN families f ON f.id = d.family_id
      WHERE (@day IS NULL OR d.day = @day)
      ORDER BY d.id DESC LIMIT @limit`).all({ day: day ?? null, limit });
}

function getDistribution(db, id) {
  const row = db.prepare(
    `SELECT d.id, d.family_id AS familyId, f.family_code AS familyCode, d.pack_type AS packType, d.quantity, d.day, d.issued_at AS issuedAt
       FROM distributions d JOIN families f ON f.id = d.family_id WHERE d.id = ?`).get(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', `Distribution ${id} not found`);
  return row;
}

/**
 * Issues relief packs to a family. Two statements that must succeed together:
 *   1. decrease pack_stock     (CHECK quantity >= 0 rejects issuing more than is on hand)
 *   2. insert the distribution (UNIQUE(family_id, pack_type, day) rejects a duplicate)
 */
export function issuePack(db, { familyId, packType, quantity = 1, day = today() }) {
  const dec = db.prepare(
    `UPDATE pack_stock SET quantity = quantity - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE pack_type = ?`)
    .run(quantity, packType);
  if (dec.changes === 0) throw new ApiError(404, 'NOT_FOUND', `Pack type "${packType}" not found`);
  const ins = db.prepare('INSERT INTO distributions (family_id, pack_type, quantity, day) VALUES (?, ?, ?, ?)')
    .run(familyId, packType, quantity, day);
  return getDistribution(db, ins.lastInsertRowid);
}

/** Cancels a distribution and returns its packs to stock (two statements, one transaction). */
export function cancelDistribution(db, id) {
  const d = getDistribution(db, id);
  db.prepare(`UPDATE pack_stock SET quantity = quantity + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE pack_type = ?`)
    .run(d.quantity, d.packType);
  db.prepare('DELETE FROM distributions WHERE id = ?').run(id);
  return d;
}

/** Failure demo: issue a pack that the family already received today (UNIQUE violation). */
export function duplicateDistribution(db, { familyId, packType } = {}) {
  let existing = familyId && packType
    ? db.prepare('SELECT family_id AS familyId, pack_type AS packType, day FROM distributions WHERE family_id = ? AND pack_type = ? AND day = ?')
      .get(familyId, packType, today())
    : db.prepare('SELECT family_id AS familyId, pack_type AS packType, day FROM distributions WHERE day = ? ORDER BY id LIMIT 1').get(today());
  if (!existing) {
    // No distribution today yet: create a valid one first (inside the same transaction) ...
    const fam = familyId ?? db.prepare('SELECT id FROM families ORDER BY id LIMIT 1').get()?.id;
    const pack = packType ?? db.prepare('SELECT pack_type AS t FROM pack_stock WHERE quantity > 0 ORDER BY pack_type LIMIT 1').get()?.t;
    if (!fam || !pack) throw new ApiError(409, 'NOTHING_TO_DUPLICATE', 'Need at least one family and one stocked pack type');
    issuePack(db, { familyId: fam, packType: pack });
    existing = { familyId: fam, packType: pack, day: today() };
  }
  // ... then issue it again: stock is decreased first, then the INSERT violates UNIQUE.
  return issuePack(db, existing);
}

// ---------- overview, snapshot, audit ----------

export function overview(db) {
  const d = today();
  return {
    counts: db.prepare(
      `SELECT (SELECT COUNT(*) FROM families) AS families,
              (SELECT COALESCE(SUM(members), 0) FROM families) AS people,
              (SELECT COALESCE(SUM(quantity), 0) FROM pack_stock) AS packsInStock,
              (SELECT COUNT(*) FROM distributions WHERE day = @d) AS distributionsToday,
              (SELECT COUNT(DISTINCT family_id) FROM distributions WHERE day = @d) AS familiesServedToday`).get({ d }),
    packs: listPacks(db),
    issuedTodayByPack: db.prepare(
      'SELECT pack_type AS packType, SUM(quantity) AS issued FROM distributions WHERE day = ? GROUP BY pack_type ORDER BY pack_type').all(d),
    day: d,
  };
}

export function snapshot(db) {
  return {
    packStock: db.prepare('SELECT pack_type AS packType, quantity FROM pack_stock ORDER BY pack_type').all(),
    families: db.prepare('SELECT id, family_code AS familyCode, head_name AS headName, members, barangay FROM families ORDER BY id').all(),
    distributionsToday: db.prepare(
      `SELECT d.id, f.family_code AS familyCode, d.pack_type AS packType, d.quantity
         FROM distributions d JOIN families f ON f.id = d.family_id WHERE d.day = ? ORDER BY d.id`).all(today()),
  };
}

export const snapshotKeys = {
  packStock: (r) => r.packType,
  families: (r) => String(r.id),
  distributionsToday: (r) => String(r.id),
};

const OUTCOME_BY_ENTRY = { BEGIN: 'ok', COMMIT: 'committed', ROLLBACK: 'rolled_back', EXPIRED: 'expired' };

export function writeTxAudit(db, view) {
  const finalOutcome = view.status === 'committed' ? 'committed' : view.status === 'expired' ? 'expired' : 'rolled_back';
  const insert = db.prepare('INSERT INTO audit_log (tx_id, event, outcome, detail, created_at) VALUES (?, ?, ?, ?, ?)');
  db.transaction(() => {
    for (const e of view.timeline) {
      insert.run(
        view.txId,
        e.type === 'OPERATION' ? e.operation : e.type,
        e.type === 'OPERATION' ? (e.status === 'failed' ? 'error' : finalOutcome) : OUTCOME_BY_ENTRY[e.type],
        JSON.stringify({ summary: e.summary, statement: e.statement, reason: e.reason, error: e.error }),
        e.at,
      );
    }
  })();
}

export function writeAudit(db, event, outcome, detail) {
  db.prepare('INSERT INTO audit_log (event, outcome, detail) VALUES (?, ?, ?)').run(event, outcome, JSON.stringify(detail ?? {}));
}

export function listAudit(db, limit = 100) {
  return db.prepare('SELECT id, tx_id AS txId, event, outcome, detail, created_at AS createdAt FROM audit_log ORDER BY id DESC LIMIT ?')
    .all(limit).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
}
