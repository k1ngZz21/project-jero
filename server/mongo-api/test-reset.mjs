// Restores the MongoDB TEST database to its seed state before automated tests.
// deleteMany only (no drop), and only for a database whose name ends in "_test".
import { seedIncidents } from '../../db/mongo/seed.mjs';

export async function resetMongoTestData(db) {
  if (!db.databaseName.endsWith('_test')) throw new Error(`Refusing to reset "${db.databaseName}": only *_test databases may be reset`);
  for (const name of ['dispatches', 'incidents', 'audit_log']) await db.collection(name).deleteMany({});
  await db.collection('incidents').insertMany(seedIncidents());
}
