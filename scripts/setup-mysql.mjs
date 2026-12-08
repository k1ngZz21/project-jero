// Creates the isolated ReliefNet MySQL database, its tables and seed data.
//
//   node scripts/setup-mysql.mjs            -> dry run: checks + prints the plan, changes nothing
//   node scripts/setup-mysql.mjs --apply    -> executes the plan
//   add --test to target MYSQL_TEST_DATABASE (reliefnet_test) instead
//
// Safety guards:
//   * refuses to run unless the server is MySQL 8.x (not MariaDB)
//   * refuses to run if the target database already exists (never modifies it)
//   * only accepts the database names `reliefnet` / `reliefnet_test`
//   * never issues DROP / TRUNCATE; never touches users or privileges
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { ROOT_DIR, config } from '../server/shared/config.mjs';

const apply = process.argv.includes('--apply');
const target = process.argv.includes('--test') ? 'test' : 'dev';
const dbName = target === 'test' ? process.env.MYSQL_TEST_DATABASE : process.env.MYSQL_DATABASE;

function fail(message) {
  console.error(`\n[STOPPED] ${message}`);
  process.exit(1);
}

if (!/^reliefnet(_test)?$/.test(dbName ?? '')) {
  fail(`Refusing to use database name "${dbName}". Allowed: reliefnet, reliefnet_test.`);
}
if (!process.env.MYSQL_USER) fail('MYSQL_USER is not set in .env.');

const host = process.env.MYSQL_HOST ?? '127.0.0.1';
const port = Number(process.env.MYSQL_PORT ?? 3306);
console.log(`Connecting to MySQL at ${host}:${port} as "${process.env.MYSQL_USER}" (password not shown)...`);

let conn;
try {
  conn = await mysql.createConnection({
    ...config.mysql.connectionOptions({ withDatabase: false }),
    multipleStatements: true,
  });
} catch (err) {
  fail(`Could not connect/authenticate: ${err.code ?? ''} ${err.message}`);
}

try {
  const [[{ version }]] = await conn.query('SELECT VERSION() AS version');
  console.log(`Server version: ${version}`);
  if (!/^8\./.test(version) || /mariadb/i.test(version)) {
    fail(`Server at ${host}:${port} is not MySQL 8.x (got ${version}). Check MYSQL_PORT.`);
  }

  const [existing] = await conn.query('SHOW DATABASES LIKE ?', [dbName]);
  if (existing.length > 0) {
    fail(`Database "${dbName}" already exists. Nothing was changed. Ask before modifying it.`);
  }
  console.log(`Database "${dbName}" does not exist yet — safe to create.`);

  const schema = fs.readFileSync(path.join(ROOT_DIR, 'db/mysql/schema.sql'), 'utf8');
  const seed = fs.readFileSync(path.join(ROOT_DIR, 'db/mysql/seed.sql'), 'utf8');

  console.log('\nPlanned operations (affect ONLY the new database):');
  console.log(`  1. CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  console.log(`  2. Create tables in \`${dbName}\`: warehouses, relief_items, inventory, stock_transfers, audit_log (db/mysql/schema.sql)`);
  console.log(`  3. Insert seed rows into \`${dbName}\` (db/mysql/seed.sql)`);

  if (!apply) {
    console.log('\nDry run only. Re-run with --apply to execute.');
    process.exit(0);
  }

  await conn.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await conn.changeUser({ database: dbName });
  await conn.query(schema);
  await conn.query(seed);

  const [tables] = await conn.query('SHOW TABLES');
  const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM inventory');
  console.log(`\nDone. Tables: ${tables.map((t) => Object.values(t)[0]).join(', ')}. Inventory rows: ${n}.`);
} catch (err) {
  fail(`${err.code ?? ''} ${err.message}\n(If the database was partially created it was left as-is for inspection; nothing was dropped.)`);
} finally {
  await conn?.end();
}
