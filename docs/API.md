# ReliefNet API Reference

ReliefNet has three independent APIs. Each one is a separate Node.js process, connects to
exactly one database, and listens on `127.0.0.1` only.

| API | Base URL | Database | Start with |
|---|---|---|---|
| MySQL API | `http://127.0.0.1:4001/api/mysql` | MySQL 8.0, database `reliefnet` | `npm run api:mysql` |
| SQLite API | `http://127.0.0.1:4002/api/sqlite` | SQLite file `data/reliefnet.db` | `npm run api:sqlite` |
| MongoDB API | `http://127.0.0.1:4003/api/mongo` | MongoDB 7, replica set `rs0`, database `reliefnet` | `npm run api:mongo` |

`npm run api` starts all three. A request sent to the wrong process returns 404. For example,
`:4001/api/sqlite/...` does not exist.

---

## 1. Response format

Every endpoint returns JSON in one of two shapes.

**Success**

```json
{ "ok": true, "data": { }, "meta": { "pending": true, "committed": false, "txId": "…" } }
```

`meta` is present on reads and writes:
- `pending: true` means the change was made inside an open transaction and is not yet committed.
- `pending: false, committed: true` means the change is already saved.
- On reads, `view` is `inside-transaction` or `committed`.

**Error**

```json
{
  "ok": false,
  "error": { "code": "CHECK_CONSTRAINT_VIOLATED", "message": "…", "details": { } },
  "transaction": { "txId": "…", "status": "rolled_back", "autoRolledBack": true, "reason": "…" }
}
```

`transaction` appears only when the failure rolled back an open transaction.

### Common error codes

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Body or parameter failed validation. `details` lists each field. Unknown fields are rejected. |
| 400 | `INVALID_JSON` | Body is not valid JSON |
| 400 | `TX_HEADERS_INCOMPLETE` | Only one of `X-Tx-Id` / `X-Tx-Token` was sent |
| 401 | `TX_TOKEN_REQUIRED` | `/tx/:txId/...` called without `X-Tx-Token` |
| 403 | `TX_FORBIDDEN` | Token does not match: the transaction belongs to another client |
| 404 | `NOT_FOUND`, `TX_NOT_FOUND` | Record or transaction does not exist |
| 409 | `TX_NOT_ACTIVE` | Transaction already committed, rolled back or expired |
| 429 | `TOO_MANY_TRANSACTIONS` | Too many open transactions on this API |
| 503 | `DB_UNAVAILABLE` | The API's database cannot be reached |

Database-specific codes are listed in each API section.

---

## 2. Transactions (same protocol in all three APIs)

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/tx/begin` | Opens a transaction on a **dedicated** connection or session. Returns `txId` and a secret `txToken`. |
| `GET` | `/tx` | Open and recent transactions. Tokens are never included. |
| `GET` | `/tx/:txId` | Full state: `timeline`, `operations`, `before`, `after`, `diff` |
| `GET` | `/tx/:txId/lens` | **Isolation Lens**: `inside` (read through the transaction) vs `committed` (read on another connection) |
| `POST` | `/tx/:txId/commit` | COMMIT. Answers only after the database confirms. |
| `POST` | `/tx/:txId/rollback` | ROLLBACK / abort |
| `POST` | `/tx/:txId/inject-failure` | Runs a real constraint-violating operation inside the transaction (see each API) |

All `/tx/:txId/...` routes need the header `X-Tx-Token: <txToken>`.

**Making changes inside a transaction.** Send any write endpoint (POST/PUT/DELETE) with both headers:

```
X-Tx-Id: <txId>
X-Tx-Token: <txToken>
```

The change runs on the transaction's connection and stays pending until COMMIT. Read endpoints
with the same headers show the data *as the transaction sees it*. Writes without these headers
run in their own short transaction and are committed immediately.

**Rules**

1. **All or nothing.** If any operation inside a transaction fails, the API rolls back the *whole*
   transaction, including earlier successful operations. The error response says so in `transaction`.
2. **Ownership.** Only the client holding `txToken` can use, view, commit or roll back the
   transaction. The server stores only a SHA-256 hash of the token.
3. **Idle timeout.** A transaction with no activity for 45 s (`TX_IDLE_TIMEOUT_MS`) is rolled
   back. Its status becomes `expired`.
4. **MongoDB lifetime cap.** MongoDB aborts transactions older than 60 s by itself, so the
   MongoDB API ends any transaction older than 55 s.
5. **Shutdown.** On Ctrl+C (SIGINT) or SIGTERM, every open transaction is rolled back before the
   process exits.
6. **One at a time.** Operations on the same transaction are run sequentially.
7. **No cross-database transactions.** Each transaction belongs to one database only.

**Timeline and snapshots.**
- `timeline` records `BEGIN`, each `OPERATION` (`pending` or `failed`), and the final `COMMIT`, `ROLLBACK` or `EXPIRED`, with ISO timestamps.
- `operations[].status` holds each change's final state: `pending`, `committed` or `rolled_back`.
- `before` is taken at BEGIN and `after` at the end.
- `diff` lists `added`, `removed` and `changed` rows per table.

### Example: transfer, inspect, commit (MySQL)

```bash
curl -s -X POST http://127.0.0.1:4001/api/mysql/tx/begin
# -> { "ok": true, "data": { "txId": "T", "txToken": "K", "status": "active", ... } }

curl -s -X POST http://127.0.0.1:4001/api/mysql/transfers \
  -H "Content-Type: application/json" -H "X-Tx-Id: T" -H "X-Tx-Token: K" \
  -d '{"fromWarehouseId":1,"toWarehouseId":2,"itemId":1,"quantity":100}'
# -> meta.pending = true

curl -s http://127.0.0.1:4001/api/mysql/tx/T/lens -H "X-Tx-Token: K"
# -> inside shows the moved stock, committed does not

curl -s -X POST http://127.0.0.1:4001/api/mysql/tx/T/commit -H "X-Tx-Token: K"
```

---

## 3. MySQL API: Central Command (`:4001/api/mysql`)

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/health` | | Server version, schema, open transactions. 503 if MySQL is down. |
| GET | `/overview` | | Counts, low-stock rows (< 50), units per category |
| GET | `/warehouses` | | With total units per warehouse |
| GET | `/warehouses/:id` | | |
| POST | `/warehouses` | `{ code, name, region }` | `code`: `A-Z 0-9 -`, 2–10 characters |
| PUT | `/warehouses/:id` | any of `code, name, region` | |
| DELETE | `/warehouses/:id` | | 409 `ROW_IN_USE` if it still has stock (FK RESTRICT) |
| GET | `/items` | | |
| POST | `/items` | `{ sku, name, category, unit }` | `category`: food, water, hygiene, medical, shelter |
| PUT | `/items/:id` | any of the above | |
| DELETE | `/items/:id` | | |
| GET | `/inventory` | `?warehouseId=` | |
| PUT | `/inventory` | `{ warehouseId, itemId, quantity }` | Sets a stock level (creates the row if needed) |
| DELETE | `/inventory/:warehouseId/:itemId` | | |
| GET | `/transfers` | | Last 50 transfers |
| POST | `/transfers` | `{ fromWarehouseId, toWarehouseId, itemId, quantity, note? }` | **Main transaction**: subtract, then add, then record |
| GET | `/audit` | `?limit=` (max 500) | |

**Failure injection:** moves `current stock + 1` units from the lowest-stock row. Optional body:
`{ fromWarehouseId, toWarehouseId, itemId }`. MySQL rejects it with
`ER_CHECK_CONSTRAINT_VIOLATED` (`chk_inventory_quantity_non_negative`) and returns 422.

**MySQL error codes:**
- `CHECK_CONSTRAINT_VIOLATED` (422)
- `DUPLICATE_ENTRY` (409)
- `FOREIGN_KEY_VIOLATION` (422)
- `ROW_IN_USE` (409)
- `NO_SOURCE_STOCK` (404)
- `LOCK_WAIT_TIMEOUT` (409): another transaction holds the row lock. The API waits at most 5 s (`innodb_lock_wait_timeout`).

## 4. SQLite API: Evacuation Center Kiosk (`:4002/api/sqlite`)

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/health` | | SQLite version, file path, `journal_mode` (wal) |
| GET | `/overview` | | Families, people, packs in stock, today's distributions |
| GET | `/families` | | With packs issued today / in total |
| GET | `/families/:id` | | |
| POST | `/families` | `{ familyCode, headName, members, barangay }` | `familyCode` like `FAM-0001`. `members` is 1–30. |
| PUT | `/families/:id` | any of the above | |
| DELETE | `/families/:id` | | 409 `FOREIGN_KEY_VIOLATION` if the family received packs |
| GET | `/packs` | | |
| POST | `/packs` | `{ packType, label, quantity }` | `packType`: food, water, hygiene, medical |
| PUT | `/packs/:packType` | `{ label?, quantity? }` | |
| DELETE | `/packs/:packType` | | |
| GET | `/distributions` | `?day=YYYY-MM-DD` | |
| POST | `/distributions` | `{ familyId, packType, quantity?, day? }` | **Main transaction**: decrease stock, then insert distribution |
| DELETE | `/distributions/:id` | | Cancels the distribution and returns the packs to stock |
| GET | `/audit` | `?limit=` | |

**Failure injection:** issues a pack the family already received today. Optional body:
`{ familyId, packType }`. If nothing was issued today, a valid distribution is created first
inside the same transaction. The stock is decreased, then the INSERT violates
`UNIQUE(family_id, pack_type, day)` and the API returns 409 `UNIQUE_CONSTRAINT_VIOLATED`.

**SQLite write lock.** `BEGIN IMMEDIATE` takes SQLite's single, database-wide write lock.
While one transaction is open:
- a second `POST /tx/begin`, or any write, returns 409 `WRITE_LOCK_HELD`;
- reads still work and show committed data (WAL mode).

**SQLite error codes:**
- `UNIQUE_CONSTRAINT_VIOLATED` (409)
- `CHECK_CONSTRAINT_VIOLATED` (422)
- `FOREIGN_KEY_VIOLATION` (409)
- `WRITE_LOCK_HELD` (409)

## 5. MongoDB API: Field Reports (`:4003/api/mongo`)

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/health` | | Version, replica set, member state, `transactionsSupported` |
| GET | `/overview` | | Incidents by status and type, families affected, packs dispatched |
| GET | `/incidents` | `?status=&type=` | With dispatch count per incident |
| GET | `/incidents/:id` | | `:id` is a 24-character hex ObjectId |
| POST | `/incidents` | `{ type, title, location:{barangay, municipality, coordinates?}, severity, affectedFamilies?, details?, needs? }` | `details` is free-form per disaster type |
| PUT | `/incidents/:id` | any of `title, location, severity, status, affectedFamilies, details, needs` | Adds an `updated` timeline entry |
| DELETE | `/incidents/:id` | | 409 `HAS_DISPATCHES` if dispatches reference it |
| POST | `/incidents/:id/dispatch` | `{ packs, vehicle, team, notes? }` | **Main transaction**: set status `dispatched`, push a timeline entry, insert the dispatch |
| GET | `/dispatches` | `?incidentId=` | |
| PUT | `/dispatches/:id` | `{ status?, notes? }` | `status`: en_route, delivered, cancelled |
| DELETE | `/dispatches/:id` | | |
| GET | `/audit` | `?limit=` | |

**Failure injection:** updates an incident (status and timeline), then inserts a dispatch with
`packs: -5`. Optional body: `{ incidentId }`. The collection's `$jsonSchema` validator
(`packs` minimum 1) rejects it with MongoDB error code 121, and the API returns 422
`DOCUMENT_VALIDATION_FAILED` with the rules that failed. The normal dispatch endpoint rejects
`packs < 1` itself (400), so this injection is the way to see MongoDB's own validator reject a document.

Transactions use `readConcern: snapshot` and `writeConcern: majority`.

**MongoDB error codes:**
- `DOCUMENT_VALIDATION_FAILED` (422)
- `WRITE_CONFLICT` (409): another transaction changed the same document
- `INVALID_STATUS` (409)
- `HAS_DISPATCHES` (409)
- `DUPLICATE_KEY` (409)

---

## 6. Audit trail

Each API writes its own `audit_log` table or collection in its own database.

- A write outside a transaction is logged immediately with outcome `ok` or `error`.
- A transaction's timeline is logged **after** it ends, by a separate autocommit write. One row is
  written per timeline entry, with outcomes `ok`, `committed`, `rolled_back`, `error` or `expired`.
  Because this write is outside the transaction, rolled-back and expired attempts are kept.
- SQLite: while a transaction holds the write lock, audit rows for other rejected writes wait in
  memory. They are stored as soon as the lock is released, with a `queuedAt` time.

### Limitation: the audit trail is not crash-proof

A transaction's timeline is held **in the API's memory** until the transaction ends. If the API
process crashes or is killed (for example, by Task Manager or a power loss) while a transaction is
open:

- the **database** still discards the uncommitted changes, because the connection or session dies;
- but the **audit entries for that unfinished transaction are lost**. They were never written.

The same applies to SQLite audit rows still waiting in the in-memory queue. A normal shutdown
(Ctrl+C) is different: open transactions are rolled back and their audit entries are written.

## 7. Security notes

- APIs listen on `127.0.0.1` only. CORS allows only `http://localhost:*` and `http://127.0.0.1:*`.
- Every request body is validated, and unknown fields are rejected. All SQL uses parameters, never string building.
- Credentials come from `.env`. Passwords are never logged or returned.
- MongoDB runs without authentication. It is reachable only from this computer (`127.0.0.1:27017`).
- There is no user login. The project is a local lab demonstration, not a multi-user production system.
