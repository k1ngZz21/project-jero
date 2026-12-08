// Restores the MySQL TEST database to its seed state before automated tests.
// DELETE only (no DROP/TRUNCATE), and only when connected to a database ending in "_test".
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../shared/config.mjs';

const TABLES_CHILD_FIRST = ['stock_transfers', 'inventory', 'relief_items', 'warehouses', 'audit_log'];

export async function resetMysqlTestData(pool) {
  const [[{ db }]] = await pool.query('SELECT DATABASE() AS db');
  if (!db || !db.endsWith('_test')) throw new Error(`Refusing to reset "${db}": only *_test databases may be reset`);
  const conn = await pool.getConnection();
  try {
    await conn.query('START TRANSACTION');
    for (const table of TABLES_CHILD_FIRST) await conn.query(`DELETE FROM ${table}`);
    const seed = fs.readFileSync(path.join(ROOT_DIR, 'db/mysql/seed.sql'), 'utf8');
    const statements = seed.split(/;\s*(?:\r?\n|$)/).map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
    for (const sql of statements) await conn.query(sql);
    await conn.query('COMMIT');
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
