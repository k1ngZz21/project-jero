# ReliefNet — Disaster Relief Logistics

ReliefNet manages relief inventory, evacuation-center distributions and disaster field reports
using three independent databases, each with its own API and dashboard:

| Part | Database | Role |
|---|---|---|
| Central Command | MySQL 8.0 (port 3306) | Warehouses, relief items, inventory, stock transfers |
| Evacuation Center Kiosk | SQLite (`data/reliefnet.db`) | Families, relief pack stock, distributions |
| Field Reports | MongoDB 7, single-node replica set `rs0` (Docker) | Incident reports, dispatches |

Each database runs its own native transactions. **No transaction spans more than one database.**

> Status: Phase 3 complete: databases and the three APIs are done.
> The dashboards, architecture diagrams and the exam demo script come in later phases.
> API reference: [docs/API.md](docs/API.md)

## Running the APIs

```bash
npm run api          # starts all three (MySQL :4001, SQLite :4002, MongoDB :4003)
npm run api:mysql    # or start them one at a time
npm test             # automated tests against the *_test databases
```

Tests use only `reliefnet_test` (MySQL and MongoDB) and `data/reliefnet.test.db`. Before each
test, the test data is cleared with `DELETE` and re-seeded. The development databases are never touched.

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
