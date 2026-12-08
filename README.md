# ReliefNet — Disaster Relief Logistics

ReliefNet manages relief inventory, evacuation-center distributions and disaster field reports
using three independent databases, each with its own API and dashboard:

| Part | Database | Role |
|---|---|---|
| Central Command | MySQL 8.0 (port 3306) | Warehouses, relief items, inventory, stock transfers |
| Evacuation Center Kiosk | SQLite (`data/reliefnet.db`) | Families, relief pack stock, distributions |
| Field Reports | MongoDB 7, single-node replica set `rs0` (Docker) | Incident reports, dispatches |

Each database runs its own native transactions. **No transaction spans more than one database.**

> Status: Phase 6 complete: databases, APIs, dashboards, the four distinctive features and the
> full test suite are done (test report: [docs/TESTING.md](docs/TESTING.md)). Architecture diagrams, Guided Demonstration Mode and the
> exam demo script come in later phases.
> API reference: [docs/API.md](docs/API.md)

## Running the APIs

```bash
npm run api          # starts all three (MySQL :4001, SQLite :4002, MongoDB :4003)
npm run api:mysql    # or start them one at a time
npm test             # automated tests against the *_test databases
```

Tests use only `reliefnet_test` (MySQL and MongoDB) and `data/reliefnet.test.db`. Before each
test, the test data is cleared with `DELETE` and re-seeded. The development databases are never touched.

## Running the dashboards

```bash
npm --prefix web install     # once
npm run api                  # terminal 1: the three APIs
npm run web                  # terminal 2: Vite dev server on http://127.0.0.1:5173
```

| URL | Dashboard | Talks only to |
|---|---|---|
| http://127.0.0.1:5173/mysql | Central Command (MySQL) | http://127.0.0.1:4001/api/mysql |
| http://127.0.0.1:5173/sqlite | Evacuation Kiosk (SQLite) | http://127.0.0.1:4002/api/sqlite |
| http://127.0.0.1:5173/mongo | Field Reports (MongoDB) | http://127.0.0.1:4003/api/mongo |

The overview page (`/`) only calls the three `/health` endpoints. API URLs can be changed with
`VITE_MYSQL_API_URL`, `VITE_SQLITE_API_URL` and `VITE_MONGO_API_URL` (see `web/.env.example`).

How a dashboard shows data:

- **No transaction open:** each change is saved immediately (autocommit) and shown as saved.
- **Start transaction:** the API opens a real database transaction. New changes appear as
  `PENDING · NEW`, `PENDING · CHANGED` or `PENDING · DELETE`, and the overview tiles show the committed value next to the pending one.
  The dashboard reads the data twice: inside the transaction and committed, and compares them.
- **Commit / Rollback:** the result panel shows `COMMITTED` or `ROLLED BACK`, only after the database has answered.
- **A failing change** (constraint, validation) makes the API roll back the whole transaction; the dashboard shows the database error and `ROLLED BACK`.

### Distinctive features (on every dashboard)

| Feature | Where | What it shows |
|---|---|---|
| **Isolation Lens** | Transaction inspector → *Isolation lens* | The API reads the data twice: on the transaction's own connection/handle/session, and on a separate one that sees committed data only. Rows that differ are marked `ONLY IN YOUR TX`, `CHANGED IN YOUR TX` or `DELETED IN YOUR TX`, with the inside value next to the committed one. Each dashboard explains its database's isolation (InnoDB REPEATABLE READ, SQLite WAL + `BEGIN IMMEDIATE`, MongoDB snapshot read concern). |
| **Before/After Snapshots** | Transaction inspector → *Before / after* | Committed data is captured at BEGIN and again after COMMIT/ROLLBACK, and compared row by row (added, removed, changed fields). After a rollback it shows the database is identical to the BEFORE snapshot. |
| **Failure Injection** | Side panel *Failure injection* | Sends a real, invalid operation into the open transaction: a MySQL over-transfer (CHECK constraint), a duplicate SQLite distribution (UNIQUE constraint), or a MongoDB dispatch with `packs: -5` (`$jsonSchema` validator). The database rejects it and the API rolls the whole transaction back. |
| **Transaction Timeline + Audit Trail** | Transaction inspector → *Timeline*, and the *Audit trail* tab | BEGIN, every operation (pending, failed), and COMMIT/ROLLBACK with time since BEGIN, plus all recent transactions on that API. The timeline is written to the database's own `audit_log` after the transaction ends, so rolled-back attempts are kept. |

### Frontend tests

```bash
npm run web:test     # unit tests (Vitest + Testing Library)
npm run web:e2e      # end-to-end tests in Chrome (Playwright)
npm run test:all     # backend + frontend unit + end-to-end
```

The end-to-end tests start their own APIs with `RELIEFNET_ENV=test`, refuse to run unless every API
reports a test database, and reset the test data (`DELETE` + re-seed) before running. Stop any
running development APIs and Vite server first: the tests do not reuse servers already on ports 4001–4003 or 5173.
They use the installed Google Chrome; no browser is downloaded.

## Prerequisites

- Node.js 22 or newer
- MySQL Server 8.0 (the project uses port 3306)
- Docker Desktop (runs MongoDB 7)

## Database setup

1. Copy `.env.example` to `.env` and set `MYSQL_USER` and `MYSQL_PASSWORD`.
   The account needs permission to create databases and tables.
2. Install dependencies: `npm install`
3. Run each setup script. Without `--apply` a script only prints what it would do.

```bash
# MySQL: creates `reliefnet` and `reliefnet_test`
node scripts/setup-mysql.mjs --apply
node scripts/setup-mysql.mjs --test --apply

# SQLite: creates data/reliefnet.db and data/reliefnet.test.db
node scripts/setup-sqlite.mjs --apply
node scripts/setup-sqlite.mjs --test --apply

# MongoDB: starts the reliefnet-mongo container, then initiates rs0 and creates collections
npm run db:mongo:up
node scripts/setup-mongo.mjs --apply
node scripts/setup-mongo.mjs --test --apply
```

4. Verify:

```bash
npm run db:verify              # connection + rollback check on the dev databases
npm run db:verify:test         # same, on the test databases
npm run db:check-constraints   # proves each failure demo is enforced by the database
```

### Safety rules built into the setup scripts

- They stop if the target database or file already exists, and change nothing.
- They only accept the names `reliefnet` and `reliefnet_test`.
- They never run `DROP` or `TRUNCATE` and never change MySQL users or privileges.
- `setup-mysql` stops if the server is not MySQL 8.x (for example, XAMPP's MariaDB).
- MongoDB is bound to `127.0.0.1` only. Never run `docker compose down -v`: it deletes the data volume.

### Why MongoDB runs as a replica set

MongoDB supports multi-document transactions only on a replica set or sharded cluster.
A standalone `mongod` does not. ReliefNet therefore starts `mongod --replSet rs0` with one member.
`setup-mongo.mjs` initiates the replica set and proves that a COMMIT persists and an ABORT discards.

The local MongoDB has no authentication. It is reachable only from this computer (`127.0.0.1`).
