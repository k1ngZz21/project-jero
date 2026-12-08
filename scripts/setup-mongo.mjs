// Initiates the single-node replica set rs0 (if needed), then creates the ReliefNet
// collections with $jsonSchema validators, seeds them and proves transactions work.
//
//   node scripts/setup-mongo.mjs           -> dry run: checks + prints the plan, changes nothing
//   node scripts/setup-mongo.mjs --apply   -> executes the plan
//   add --test to target MONGO_TEST_DB instead
//
// Safety: refuses to run if the target database already has collections.
import { MongoClient } from 'mongodb';
import { COLLECTIONS } from '../db/mongo/validators.mjs';
import { seedIncidents } from '../db/mongo/seed.mjs';
import '../server/shared/config.mjs'; // loads .env

const apply = process.argv.includes('--apply');
const isTest = process.argv.includes('--test');
const dbName = isTest ? (process.env.MONGO_TEST_DB ?? 'reliefnet_test') : (process.env.MONGO_DB ?? 'reliefnet');
const uri = process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';

function fail(message) {
  console.error(`\n[STOPPED] ${message}`);
  process.exit(1);
}
if (!/^reliefnet(_test)?$/.test(dbName)) fail(`Refusing to use database name "${dbName}".`);

// 1) Talk to the single mongod directly to check / initiate the replica set.
const hostPort = new URL(uri.replace(/^mongodb:/, 'http:')).host || '127.0.0.1:27017';
const direct = new MongoClient(`mongodb://${hostPort}/?directConnection=true`, { serverSelectionTimeoutMS: 5000 });
let needsInitiate = false;
try {
  await direct.connect();
  const build = await direct.db('admin').command({ buildInfo: 1 });
  console.log(`MongoDB server version: ${build.version}`);
  if (!build.version.startsWith('7.')) fail(`Expected MongoDB 7.x, got ${build.version}.`);
  try {
    const status = await direct.db('admin').command({ replSetGetStatus: 1 });
    console.log(`Replica set "${status.set}" already initiated; members: ${status.members.map((m) => `${m.name} (${m.stateStr})`).join(', ')}`);
    if (status.set !== 'rs0') fail(`Replica set is named "${status.set}", expected rs0.`);
  } catch (err) {
    if (err.codeName === 'NotYetInitialized') needsInitiate = true;
    else throw err;
  }
} catch (err) {
  await direct.close();
  fail(`Cannot reach MongoDB at ${hostPort}: ${err.message}\nStart it with: npm run db:mongo:up`);
}

console.log('\nPlanned operations (affect ONLY the reliefnet-mongo container / the target database):');
if (needsInitiate) console.log(`  1. rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })`);
console.log(`  2. Create collections in "${dbName}" with validators: ${Object.keys(COLLECTIONS).join(', ')}`);
console.log(`  3. Create indexes: incidents.status, dispatches.incidentId`);
console.log(`  4. Insert ${seedIncidents().length} seed incident documents`);
console.log(`  5. Transaction check: COMMIT one audit_log document, ABORT another and confirm it was not saved`);

if (!apply) {
  await direct.close();
  console.log('\nDry run only. Re-run with --apply to execute.');
  process.exit(0);
}

if (needsInitiate) {
  await direct.db('admin').command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] } });
  process.stdout.write('Replica set initiated. Waiting for PRIMARY');
  for (let i = 0; i < 60; i++) {
    const hello = await direct.db('admin').command({ hello: 1 });
    if (hello.isWritablePrimary) break;
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(' ok');
}
await direct.close();

// 2) Connect through the replica set URI (the same way the API will).
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
try {
  await client.connect();
  const db = client.db(dbName);
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  if (existing.length > 0) {
    fail(`Database "${dbName}" already has collections (${existing.map((c) => c.name).join(', ')}). Nothing was changed.`);
  }

  for (const [name, validator] of Object.entries(COLLECTIONS)) {
    await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
  }
  await db.collection('incidents').createIndex({ status: 1 });
  await db.collection('dispatches').createIndex({ incidentId: 1 });
  const { insertedCount } = await db.collection('incidents').insertMany(seedIncidents());
  console.log(`Collections created; ${insertedCount} incidents inserted.`);

  // Prove multi-document transactions really work on this deployment.
  const audit = db.collection('audit_log');
  const session = client.startSession();
  try {
    session.startTransaction();
    await audit.insertOne({ txId: null, event: 'setup-transaction-check', outcome: 'committed', detail: { message: 'COMMIT check during setup' }, createdAt: new Date() }, { session });
    await session.commitTransaction();

    session.startTransaction();
    const marker = `abort-check-${Date.now()}`;
    await audit.insertOne({ txId: null, event: marker, outcome: 'ok', createdAt: new Date() }, { session });
    await session.abortTransaction();
    const leaked = await audit.countDocuments({ event: marker });
    if (leaked !== 0) fail('ABORT check failed: aborted document is visible.');
    console.log('Transaction check passed: COMMIT persisted, ABORT discarded.');
  } finally {
    await session.endSession();
  }
} finally {
  await client.close();
}
