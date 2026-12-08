// Database-agnostic HTTP helpers shared by the three APIs.
// Contains NO database code: each API supplies its own error mapper.
import express from 'express';
import cors from 'cors';

/** An error with an HTTP status and a stable machine-readable code. */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Consistent success envelope: { ok: true, data, meta? } */
export function send(res, data, { status = 200, meta } = {}) {
  res.status(status).json(meta ? { ok: true, data, meta } : { ok: true, data });
}

/** Validates `input` with a zod schema; throws a 400 ApiError listing every problem. */
export function validate(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues.map((i) => ({
      path: i.path.join('.') || '(body)',
      message: i.message,
    })));
  }
  return result.data;
}

/** Parses a positive integer route parameter. */
export function intParam(value, name = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be a positive integer`);
  return n;
}

/** Reads the transaction headers. Returns null when the request is not part of a transaction. */
export function txHeaders(req) {
  const id = req.get('x-tx-id');
  const token = req.get('x-tx-token');
  if (!id && !token) return null;
  if (!id || !token) throw new ApiError(400, 'TX_HEADERS_INCOMPLETE', 'Both X-Tx-Id and X-Tx-Token headers are required');
  return { id, token };
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/** Base Express app with JSON parsing, localhost-only CORS and basic hardening. */
export function createBaseApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || LOCAL_ORIGIN.test(origin)),
    allowedHeaders: ['Content-Type', 'X-Tx-Id', 'X-Tx-Token'],
  }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  return app;
}

/**
 * Final middleware: converts any error into the JSON error envelope
 * { ok: false, error: { code, message, details? }, transaction? }.
 * `mapDbError` is supplied by each API and translates driver errors.
 */
export function errorHandler(mapDbError) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    let apiErr = err instanceof ApiError ? err : null;
    if (!apiErr && err?.type === 'entity.parse.failed') apiErr = new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    if (!apiErr && err?.type === 'entity.too.large') apiErr = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    if (!apiErr) apiErr = mapDbError(err);
    if (!apiErr) {
      console.error('[unhandled]', err);
      apiErr = new ApiError(500, 'INTERNAL_ERROR', 'Unexpected server error');
    }
    const body = { ok: false, error: { code: apiErr.code, message: apiErr.message } };
    if (apiErr.details) body.error.details = apiErr.details;
    if (err?.transaction) body.transaction = err.transaction; // set when a failure rolled a transaction back
    res.status(apiErr.status).json(body);
  };
}

export function notFoundHandler(req, res) {
  res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
}
