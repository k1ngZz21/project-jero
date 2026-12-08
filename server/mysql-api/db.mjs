// MySQL connection pool for the MySQL API only.
import mysql from 'mysql2/promise';
import { config } from '../shared/config.mjs';
import { ApiError } from '../shared/http.mjs';

export function createMysqlDb(overrides = {}) {
  const pool = mysql.createPool({
    ...config.mysql.connectionOptions(),
    ...overrides,
    connectionLimit: 25,      // up to 20 go to interactive transactions, the rest serve normal requests
    waitForConnections: true,
    queueLimit: 50,
    connectTimeout: 5000,
    dateStrings: false,
  });

  // A request blocked by another transaction's row lock fails after 5 s instead of MySQL's default 50 s.
  pool.on('connection', (conn) => {
    conn.query('SET SESSION innodb_lock_wait_timeout = 5');
  });

  return {
    pool,
    async ping() {
      const [[row]] = await pool.query('SELECT VERSION() AS version, DATABASE() AS db');
      return row;
    },
    close: () => pool.end(),
  };
}

const CONNECTION_CODES = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_CON_COUNT_ERROR', 'POOL_CLOSED',
  'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED',
]);

const SQL_CODES = {
  ER_CHECK_CONSTRAINT_VIOLATED: [422, 'CHECK_CONSTRAINT_VIOLATED'],
  ER_DUP_ENTRY: [409, 'DUPLICATE_ENTRY'],
  ER_NO_REFERENCED_ROW_2: [422, 'FOREIGN_KEY_VIOLATION'],
  ER_ROW_IS_REFERENCED_2: [409, 'ROW_IN_USE'],
  ER_LOCK_WAIT_TIMEOUT: [409, 'LOCK_WAIT_TIMEOUT'],
  ER_LOCK_DEADLOCK: [409, 'DEADLOCK'],
  ER_DATA_TOO_LONG: [400, 'VALUE_TOO_LONG'],
  ER_WARN_DATA_OUT_OF_RANGE: [422, 'VALUE_OUT_OF_RANGE'],
  WARN_DATA_TRUNCATED: [400, 'INVALID_VALUE'],
};

/** Translates mysql2 driver errors into ApiErrors. Returns null for unknown errors. */
export function mapMysqlError(err) {
  if (!err?.code) return null;
  if (CONNECTION_CODES.has(err.code) || err.fatal) {
    return new ApiError(503, 'DB_UNAVAILABLE', `MySQL is unavailable (${err.code})`);
  }
  const hit = SQL_CODES[err.code];
  if (hit) return new ApiError(hit[0], hit[1], err.sqlMessage ?? err.message, { sqlCode: err.code, errno: err.errno });
  return null;
}
