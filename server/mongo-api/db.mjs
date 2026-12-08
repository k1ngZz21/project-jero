// MongoDB client for the MongoDB API only (replica set rs0 — required for transactions).
import { MongoClient, ObjectId } from 'mongodb';
import { config } from '../shared/config.mjs';
import { ApiError } from '../shared/http.mjs';

export function createMongoDb({ uri = config.mongo.uri, dbName = config.mongo.database, serverSelectionTimeoutMS = 3000 } = {}) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS, appName: 'reliefnet-mongo-api' });
  const db = client.db(dbName);
  return {
    client,
    db,
    dbName,
    async ping() {
      await db.command({ ping: 1 });
      const build = await db.admin().command({ buildInfo: 1 });
      const rs = await db.admin().command({ replSetGetStatus: 1 });
      return { version: build.version, replicaSet: rs.set, member: rs.members.find((m) => m.self)?.stateStr };
    },
    close: () => client.close(),
  };
}

/** Parses a route parameter into an ObjectId (400 if malformed). */
export function objectId(value, name = 'id') {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be a 24-character hex ObjectId`);
  }
  return new ObjectId(value);
}

const UNAVAILABLE = new Set([
  'MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError',
  'MongoTopologyClosedError', 'MongoNotConnectedError',
]);

/** Translates MongoDB driver errors into ApiErrors. Returns null for unknown errors. */
export function mapMongoError(err) {
  if (!err) return null;
  if (UNAVAILABLE.has(err.name)) return new ApiError(503, 'DB_UNAVAILABLE', `MongoDB is unavailable (${err.name})`);
  if (err.code === 121) {
    const rules = err.errInfo?.details?.schemaRulesNotSatisfied ?? [];
    return new ApiError(422, 'DOCUMENT_VALIDATION_FAILED', 'Document failed validation (MongoDB $jsonSchema validator)', {
      mongoCode: 121,
      rulesNotSatisfied: JSON.parse(JSON.stringify(rules)),
    });
  }
  if (err.code === 11000) return new ApiError(409, 'DUPLICATE_KEY', err.message, { mongoCode: 11000 });
  if (err.code === 112 || err.hasErrorLabel?.('TransientTransactionError')) {
    return new ApiError(409, 'WRITE_CONFLICT', 'Another transaction changed the same document. Retry the operation.', { mongoCode: err.code });
  }
  if (err.code === 251) return new ApiError(409, 'TX_ABORTED_BY_SERVER', 'MongoDB already aborted this transaction', { mongoCode: 251 });
  if (err.code === 50) return new ApiError(409, 'TIMEOUT', 'The operation exceeded its time limit', { mongoCode: 50 });
  return null;
}
