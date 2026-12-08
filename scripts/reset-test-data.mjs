// Resets the three TEST databases to their seed state (DELETE + re-seed only).
// Used before end-to-end tests. Refuses to touch anything not named *_test / *.test.db.
process.env.RELIEFNET_ENV = 'test';

const { config } = await import('../server/shared/config.mjs');
const { default: mysql } = await import('mysql2/promise');
const { MongoClient } = await import('mongodb');
const { resetMysqlTestData } = await import('../server/mysql-api/test-reset.mjs');
const { resetSqliteTestData } = await import('../server/sqlite-api/test-reset.mjs');
const { resetMongoTestData } = await import('../server/mongo-api/test-reset.mjs');

const pool = mysql.createPool(config.mysql.connectionOptions());
try {
  await resetMysqlTestData(pool);
  console.log(`MySQL   ${config.mysql.database} reset`);
} finally {
  await pool.end();
}

resetSqliteTestData(config.sqlite.file);
console.log(`SQLite  ${config.sqlite.file} reset`);

const client = new MongoClient(config.mongo.uri);
try {
  await resetMongoTestData(client.db(config.mongo.database));
  console.log(`MongoDB ${config.mongo.database} reset`);
} finally {
  await client.close();
}
