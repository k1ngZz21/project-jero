// Loads ReliefNet configuration from .env (never hardcode credentials).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

const isTest = () => process.env.RELIEFNET_ENV === 'test' || process.env.VITEST === 'true';

export const config = {
  get isTest() { return isTest(); },
  txIdleTimeoutMs: Number(process.env.TX_IDLE_TIMEOUT_MS ?? 45000),
  mysql: {
    get host() { return process.env.MYSQL_HOST ?? '127.0.0.1'; },
    get port() { return Number(process.env.MYSQL_PORT ?? 3306); },
    get user() { return required('MYSQL_USER'); },
    get password() { return process.env.MYSQL_PASSWORD ?? ''; },
    get database() { return isTest() ? required('MYSQL_TEST_DATABASE') : required('MYSQL_DATABASE'); },
    apiPort: Number(process.env.MYSQL_API_PORT ?? 4001),
    // MySQL 8's caching_sha2_password needs the server RSA key on non-TLS connections.
    // Fetching it is only safe over loopback (no network path to tamper with),
    // so it is enabled for 127.0.0.1 / localhost only.
    connectionOptions({ withDatabase = true } = {}) {
      const loopback = ['127.0.0.1', 'localhost', '::1'].includes(this.host);
      return {
        host: this.host,
        port: this.port,
        user: this.user,
        password: this.password,
        ...(withDatabase ? { database: this.database } : {}),
        allowPublicKeyRetrieval: loopback,
      };
    },
  },
  sqlite: {
    get file() {
      const rel = isTest() ? (process.env.SQLITE_TEST_FILE ?? 'data/reliefnet.test.db') : (process.env.SQLITE_FILE ?? 'data/reliefnet.db');
      return path.resolve(ROOT_DIR, rel);
    },
    apiPort: Number(process.env.SQLITE_API_PORT ?? 4002),
  },
  mongo: {
    get uri() { return process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0'; },
    get database() { return isTest() ? (process.env.MONGO_TEST_DB ?? 'reliefnet_test') : (process.env.MONGO_DB ?? 'reliefnet'); },
    apiPort: Number(process.env.MONGO_API_PORT ?? 4003),
  },
};
