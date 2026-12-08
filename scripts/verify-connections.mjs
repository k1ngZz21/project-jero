// Verifies all three ReliefNet databases. Non-destructive: each check opens a
// transaction, writes a marker row/document, ROLLS IT BACK and confirms the
// marker is gone — so nothing persists.
//
//   node scripts/verify-connections.mjs          (add --test for the test databases)
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import Database from 'better-sqlite3';
import { MongoClient } from 'mongodb';
import { config } from '../server/shared/config.mjs';

if (process.argv.includes('--test')) process.env.RELIEFNET_ENV = 'test';
const results = [];
const marker = `verify-${Date.now()}`;

async function check(name, fn) {
  try {
    const info = await fn();
    results.push({ db: name, ok: true, info });
  } catch (err) {
    results.push({ db: name, ok: false, info: `${err.code ?? ''} ${err.message}`.trim() });
  }
}

await check('MySQL', async () => {
  const conn = await mysql.createConnection(config.mysql.connectionOptions());
  try {
    const [[{ v }]] = await conn.query('SELECT VERSION() AS v');
    if (!/^8\./.test(v) || /mariadb/i.test(v)) throw new Error(`Not MySQL 8 (${v})`);
    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM inventory');
    await conn.beginTransaction();
    await conn.query("INSERT INTO audit_log (event, outcome) VALUES (?, 'ok')", [marker]);
    await conn.rollback();
    const [[{ leaked }]] = await conn.query('SELECT COUNT(*) AS leaked FROM audit_log WHERE event = ?', [marker]);
    if (leaked !== 0) throw new Error('ROLLBACK check failed');
    return `MySQL ${v}, db=${config.mysql.database}, inventory rows=${n}, rollback check passed`;
  } finally {
    await conn.end();
  }
});

await check('SQLite', async () => {
  if (!fs.existsSync(config.sqlite.file)) throw new Error(`File not found: ${config.sqlite.file}`);
  const db = new Database(config.sqlite.file, { fileMustExist: true });
  try {
    const { v } = db.prepare('SELECT sqlite_version() AS v').get();
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM families').get();
    db.exec('BEGIN IMMEDIATE');
    db.prepare("INSERT INTO audit_log (event, outcome) VALUES (?, 'ok')").run(marker);
    db.exec('ROLLBACK');
    const { leaked } = db.prepare('SELECT COUNT(*) AS leaked FROM audit_log WHERE event = ?').get(marker);
    if (leaked !== 0) throw new Error('ROLLBACK check failed');
    return `SQLite ${v}, file=${config.sqlite.file}, families=${n}, rollback check passed`;
  } finally {
    db.close();
  }
});

await check('MongoDB', async () => {
  const client = new MongoClient(config.mongo.uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db(config.mongo.database);
    const status = await client.db('admin').command({ replSetGetStatus: 1 });
    const n = await db.collection('incidents').countDocuments();
    const session = client.startSession();
    try {
      session.startTransaction();
      await db.collection('audit_log').insertOne({ event: marker, outcome: 'ok', createdAt: new Date() }, { session });
      await session.abortTransaction();
    } finally {
      await session.endSession();
    }
    const leaked = await db.collection('audit_log').countDocuments({ event: marker });
    if (leaked !== 0) throw new Error('ABORT check failed');
    return `replica set ${status.set} (${status.members[0].stateStr}), db=${config.mongo.database}, incidents=${n}, abort check passed`;
  } finally {
    await client.close();
  }
});

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.db.padEnd(8)} ${r.info}`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
