// Creates the ReliefNet SQLite database file with its schema and seed data.
//
//   node scripts/setup-sqlite.mjs           -> dry run: prints the plan, changes nothing
//   node scripts/setup-sqlite.mjs --apply   -> creates the file
//   add --test to target SQLITE_TEST_FILE instead
//
// Safety: refuses to run if the target file already exists (never overwrites it).
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ROOT_DIR } from '../server/shared/config.mjs';

const apply = process.argv.includes('--apply');
const isTest = process.argv.includes('--test');
const rel = isTest ? (process.env.SQLITE_TEST_FILE ?? 'data/reliefnet.test.db') : (process.env.SQLITE_FILE ?? 'data/reliefnet.db');
const file = path.resolve(ROOT_DIR, rel);

if (!file.startsWith(path.join(ROOT_DIR, 'data') + path.sep)) {
  console.error(`[STOPPED] SQLite file must live inside the project's data/ directory (got ${file}).`);
  process.exit(1);
}
if (fs.existsSync(file)) {
  console.error(`[STOPPED] ${rel} already exists. It was not modified.`);
  process.exit(1);
}

console.log('Planned operations (affect ONLY the new file):');
console.log(`  1. Create directory data/ if missing`);
console.log(`  2. Create new SQLite file ${rel} (journal_mode = WAL)`);
console.log(`  3. Create tables: families, pack_stock, distributions, audit_log (db/sqlite/schema.sql)`);
console.log(`  4. Insert seed rows (db/sqlite/seed.sql)`);

if (!apply) {
  console.log('\nDry run only. Re-run with --apply to execute.');
  process.exit(0);
}

fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new Database(file);
try {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const schema = fs.readFileSync(path.join(ROOT_DIR, 'db/sqlite/schema.sql'), 'utf8');
  const seed = fs.readFileSync(path.join(ROOT_DIR, 'db/sqlite/seed.sql'), 'utf8');
  db.exec('BEGIN');
  db.exec(schema);
  db.exec(seed);
  db.exec('COMMIT');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM families').get();
  console.log(`\nDone. Tables: ${tables.map((t) => t.name).join(', ')}. Families: ${n}.`);
} catch (err) {
  if (db.inTransaction) db.exec('ROLLBACK');
  console.error(`[FAILED] ${err.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
