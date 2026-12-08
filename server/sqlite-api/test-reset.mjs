// Restores the SQLite TEST file to its seed state before automated tests.
// DELETE only (no DROP), and only for a file whose name ends in ".test.db".
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../shared/config.mjs';
import { openHandle } from './db.mjs';

export function resetSqliteTestData(file) {
  if (!path.basename(file).endsWith('.test.db')) throw new Error(`Refusing to reset "${file}": only *.test.db files may be reset`);
  const db = openHandle(file, { busyTimeoutMs: 2000 });
  try {
    const seed = fs.readFileSync(path.join(ROOT_DIR, 'db/sqlite/seed.sql'), 'utf8');
    db.transaction(() => {
      for (const table of ['distributions', 'families', 'pack_stock', 'audit_log']) db.prepare(`DELETE FROM ${table}`).run();
      db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('distributions', 'families', 'audit_log')").run();
      db.exec(seed);
    })();
  } finally {
    db.close();
  }
}
