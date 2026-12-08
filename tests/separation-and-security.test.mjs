// Architecture and hardening checks:
//  1. Each API's code imports only its own database driver (static check of the source).
//  2. Each running API serves only its own routes.
//  3. HTTP hardening: localhost-only CORS, security headers, body size limit, no stack traces.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { ROOT_DIR } from '../server/shared/config.mjs';
import { createMysqlApi } from '../server/mysql-api/app.mjs';
import { createSqliteApi } from '../server/sqlite-api/app.mjs';
import { createMongoApi } from '../server/mongo-api/app.mjs';

const DRIVERS = { mysql: 'mysql2', sqlite: 'better-sqlite3', mongo: 'mongodb' };

function importsOf(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*|^import\s*)['"]([^'"]+)['"]/gm)) out.push({ file: f, spec: m[1] });
  }
  return out;
}

describe('API separation (source code)', () => {
  for (const [name, driver] of Object.entries(DRIVERS)) {
    it(`${name}-api imports only ${driver} and never another API or driver`, () => {
      const imports = importsOf(path.join(ROOT_DIR, 'server', `${name}-api`));
      expect(imports.length).toBeGreaterThan(0);
      const otherDrivers = Object.values(DRIVERS).filter((d) => d !== driver);
      const otherApis = Object.keys(DRIVERS).filter((n) => n !== name).map((n) => `${n}-api`);
      for (const { file, spec } of imports) {
        expect(otherDrivers.some((d) => spec === d || spec.startsWith(`${d}/`)), `${file} imports ${spec}`).toBe(false);
        expect(otherApis.some((a) => spec.includes(a)), `${file} imports ${spec}`).toBe(false);
      }
      expect(imports.some(({ spec }) => spec === driver || spec.startsWith(`${driver}/`))).toBe(true);
    });
  }

  it('the shared layer contains no database driver', () => {
    const imports = importsOf(path.join(ROOT_DIR, 'server', 'shared'));
    for (const { file, spec } of imports) {
      expect(Object.values(DRIVERS).some((d) => spec === d || spec.startsWith(`${d}/`)), `${file} imports ${spec}`).toBe(false);
    }
  });
});

describe('API separation (running servers)', () => {
  let apis;
  beforeAll(() => {
    apis = { mysql: createMysqlApi(), sqlite: createSqliteApi(), mongo: createMongoApi() };
  });
  afterAll(async () => {
    for (const a of Object.values(apis ?? {})) await a?.close();
  });

  it('each API answers only under its own prefix', async () => {
    for (const [name, api] of Object.entries(apis)) {
      const http = request(api.app);
      await http.get(`/api/${name}/health`).expect(200);
      for (const other of Object.keys(apis).filter((n) => n !== name)) {
        const res = await http.get(`/api/${other}/health`).expect(404);
        expect(res.body.ok).toBe(false);
      }
    }
  });

  it('each API reports only its own database', async () => {
    const m = (await request(apis.mysql.app).get('/api/mysql/health')).body.data;
    const s = (await request(apis.sqlite.app).get('/api/sqlite/health')).body.data;
    const g = (await request(apis.mongo.app).get('/api/mongo/health')).body.data;
    expect(m.schema).toBe('reliefnet_test');
    expect(String(s.file)).toMatch(/reliefnet\.test\.db$/);
    expect(g.dbName).toBe('reliefnet_test');
  });

  it('a transaction id from one API is unknown to another', async () => {
    const begun = (await request(apis.sqlite.app).post('/api/sqlite/tx/begin').expect(201)).body.data;
    try {
      const res = await request(apis.mysql.app).get(`/api/mysql/tx/${begun.txId}`).set('X-Tx-Token', begun.txToken);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('TX_NOT_FOUND');
    } finally {
      await request(apis.sqlite.app).post(`/api/sqlite/tx/${begun.txId}/rollback`).set('X-Tx-Token', begun.txToken).expect(200);
    }
  });
});

describe('HTTP hardening', () => {
  let api;
  let http;
  beforeAll(() => {
    api = createSqliteApi();
    http = request(api.app);
  });
  afterAll(async () => { await api?.close(); });

  it('allows CORS only for localhost origins', async () => {
    const ok = await http.get('/api/sqlite/health').set('Origin', 'http://127.0.0.1:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5173');
    const evil = await http.get('/api/sqlite/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only the transaction headers in preflight', async () => {
    const res = await http.options('/api/sqlite/families').set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'X-Tx-Token');
    expect(res.headers['access-control-allow-headers']).toMatch(/X-Tx-Token/i);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await http.get('/api/sqlite/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects bodies over 100 kB with 413', async () => {
    const res = await http.post('/api/sqlite/families').set('Content-Type', 'application/json')
      .send(JSON.stringify({ headName: 'x'.repeat(120 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('never returns stack traces in error responses', async () => {
    const res = await http.post('/api/sqlite/families').set('Content-Type', 'application/json').send('{bad json');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/at\s+\S+\s+\(|node_modules|\.mjs:\d+/);
  });
});
