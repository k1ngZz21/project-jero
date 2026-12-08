// Safety gate + reset before end-to-end tests.
// 1. Ask each API which database it is connected to; abort unless every one is a TEST database.
// 2. Reset the test databases to their seed data.
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

async function health(url: string) {
  const res = await fetch(url);
  const body = await res.json();
  if (!body.ok) throw new Error(`${url} is not healthy: ${JSON.stringify(body.error)}`);
  return body.data;
}

export default async function globalSetup() {
  const mysql = await health('http://127.0.0.1:4001/api/mysql/health');
  const sqlite = await health('http://127.0.0.1:4002/api/sqlite/health');
  const mongo = await health('http://127.0.0.1:4003/api/mongo/health');
  if (mysql.schema !== 'reliefnet_test' || !String(sqlite.file).endsWith('reliefnet.test.db') || mongo.dbName !== 'reliefnet_test') {
    throw new Error(`Refusing to run E2E tests: APIs are not on the test databases (${mysql.schema}, ${sqlite.file}, ${mongo.dbName})`);
  }
  execFileSync(process.execPath, [resolve(here, '../../scripts/reset-test-data.mjs')], { stdio: 'inherit' });
}
