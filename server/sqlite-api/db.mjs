// SQLite handles for the SQLite API only.
//
// * The "main" handle serves normal requests (reads see committed data only, thanks to WAL).
// * Every interactive transaction opens its OWN handle (its own connection to the file) and runs
//   BEGIN IMMEDIATE, which takes SQLite's single database-wide write lock.
// * better-sqlite3 is synchronous: a busy wait would freeze the whole API process, so lock
//   conflicts fail fast (busy_timeout 0 / 250 ms) and are reported as 409 WRITE_LOCK_HELD.
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { config } from '../shared/config.mjs';
import { ApiError } from '../shared/http.mjs';

export function openHandle(file, { busyTimeoutMs = 0 } = {}) {
  if (!fs.existsSync(file)) {
    const err = new Error(`SQLite database file not found: ${file}`);
    err.code = 'SQLITE_CANTOPEN';
    throw err;
  }
  const db = new Database(file, { fileMustExist: true, timeout: busyTimeoutMs });
  db.pragma('foreign_keys = ON'); // per-connection setting in SQLite
  return db;
}

export function createSqliteDb({ file = config.sqlite.file } = {}) {
  let main = null;
  return {
    file,
    /** Lazily opened shared handle for non-transactional requests. */
    main() {
      if (!main) main = openHandle(file, { busyTimeoutMs: 250 });
      return main;
    },
    /** A brand-new handle for one interactive transaction. */
    openTxHandle: () => openHandle(file, { busyTimeoutMs: 0 }),
    ping() {
      const db = this.main();
      return db.prepare('SELECT sqlite_version() AS version').get();
    },
    close() {
      main?.close();
      main = null;
    },
  };
}

const CODES = {
  SQLITE_CONSTRAINT_UNIQUE: [409, 'UNIQUE_CONSTRAINT_VIOLATED'],
  SQLITE_CONSTRAINT_PRIMARYKEY: [409, 'UNIQUE_CONSTRAINT_VIOLATED'],
  SQLITE_CONSTRAINT_CHECK: [422, 'CHECK_CONSTRAINT_VIOLATED'],
  SQLITE_CONSTRAINT_FOREIGNKEY: [409, 'FOREIGN_KEY_VIOLATION'],
  // ON DELETE RESTRICT is enforced internally as a trigger, so SQLite reports it this way
  SQLITE_CONSTRAINT_TRIGGER: [409, 'FOREIGN_KEY_VIOLATION'],
  SQLITE_CONSTRAINT_NOTNULL: [400, 'NOT_NULL_VIOLATION'],
  SQLITE_BUSY: [409, 'WRITE_LOCK_HELD'],
  SQLITE_LOCKED: [409, 'WRITE_LOCK_HELD'],
};

/** Translates better-sqlite3 errors into ApiErrors. Returns null for unknown errors. */
export function mapSqliteError(err) {
  const code = err?.code;
  if (!code || !String(code).startsWith('SQLITE')) return null;
  if (['SQLITE_CANTOPEN', 'SQLITE_NOTADB', 'SQLITE_CORRUPT', 'SQLITE_IOERR', 'SQLITE_READONLY'].some((c) => code.startsWith(c))) {
    return new ApiError(503, 'DB_UNAVAILABLE', `SQLite database is unavailable (${code})`);
  }
  const hit = CODES[code];
  if (!hit) return null;
  const message = hit[1] === 'WRITE_LOCK_HELD'
    ? 'Another transaction holds the SQLite write lock. SQLite allows one writer at a time — commit or roll back the open transaction first.'
    : err.message;
  return new ApiError(hit[0], hit[1], message, { sqliteCode: code });
}
