# ReliefNet — Testing

All automated tests run against real databases: MySQL 8 `reliefnet_test`, SQLite
`data/reliefnet.test.db` and MongoDB 7 `reliefnet_test` on replica set `rs0`. Nothing is mocked
except two deliberate cases: an unreachable database (to test the 503 response) and, in the
browser, a blocked API port (to test that a dashboard survives another API being down).

The development databases (`reliefnet`, `data/reliefnet.db`) are never used by tests.

## How to run

```bash
npm test             # backend: API integration + unit tests (Vitest + Supertest)
npm run web:test     # frontend unit tests (Vitest + Testing Library, jsdom)
npm run web:e2e      # end-to-end tests in Chrome (Playwright): browser -> API -> database
npm run test:all     # all three, in that order
```

Before `web:e2e`, stop any running development APIs (`npm run api`) and Vite server: the
end-to-end run starts its own servers with `RELIEFNET_ENV=test` and does not reuse servers on
ports 4001–4003 or 5173.

## Test data safety

| Safeguard | Where |
|---|---|
| Tests switch every API to the `*_test` databases (`RELIEFNET_ENV=test`) | `vitest.config.mjs`, `web/playwright.config.ts` |
| Reset refuses any database not named `*_test` / `*.test.db` | `server/*-api/test-reset.mjs` |
| Reset uses `DELETE` and re-seeding only — no `DROP`, no `TRUNCATE` | same |
| End-to-end run asks each API for its database and aborts unless all three are test databases | `web/e2e/global-setup.ts` |
| Backend tests assert the database/file name before running | `tests/*-api.test.mjs` |

## What is tested

### Backend (`tests/`, 77 tests)

| Requirement | MySQL | SQLite | MongoDB |
|---|---|---|---|
| Real CRUD on the database, input validation, unknown fields rejected | ✓ | ✓ | ✓ |
| Database constraints mapped to clear errors (UNIQUE, FK, CHECK, `$jsonSchema`) | ✓ | ✓ | ✓ |
| Business operation is atomic without an interactive transaction | transfer | issue pack | approve & dispatch |
| Pending changes invisible to other connections until COMMIT | ✓ | ✓ | ✓ |
| ROLLBACK / `abortTransaction` discards every pending change | ✓ | ✓ | ✓ |
| A failing step rolls back the whole transaction, including earlier steps | ✓ | ✓ | ✓ |
| Concurrent writer gets a clear 409 instead of hanging | row lock (5 s) | write lock | WriteConflict |
| Wrong/missing token rejected (403/401), unknown transaction 404 | ✓ | ✓ | ✓ |
| Idle transaction rolled back automatically | ✓ | ✓ (lock released) | ✓ |
| Open transactions rolled back on shutdown | ✓ | ✓ | ✓ |
| Audit entries for committed, rolled-back, failed and expired transactions survive | ✓ | ✓ (incl. queued) | ✓ |
| Database unreachable → 503, no crash | ✓ | ✓ (file not created) | ✓ |

Shared and cross-cutting (`tx-registry`, `diff`, `separation-and-security`):

- Transaction registry: limit on open transactions, maximum lifetime, COMMIT failure reported as
  rolled back (never as committed), operations of one transaction serialised, tokens hashed and never exposed.
- Before/after comparison: added, removed and changed rows; identical snapshots reported as unchanged.
- **Separation (source code):** each API imports only its own driver (`mysql2`, `better-sqlite3`,
  `mongodb`) and no other API; the shared layer imports no driver.
- **Separation (running):** each API answers only under its own prefix, reports only its own
  database, and does not know another API's transaction ids.
- **HTTP hardening:** CORS only for `localhost`/`127.0.0.1` origins, `nosniff`, `no-store`,
  no `X-Powered-By`, 100 kB body limit (413), no stack traces in error responses.

### Frontend unit tests (`web/src/test/`, 21 tests)

HTTP client (transaction headers, error envelope, unreachable API), pending/committed row
marking, Isolation Lens row comparison, before/after diff, timeline offsets, form parsers,
transaction bar states, and a check that each dashboard imports only its own API client.

### End-to-end (`web/e2e/`, 21 tests, real Chrome)

| Scenario | Spec |
|---|---|
| Rollback discards a pending transfer; data unchanged | `mysql.spec.ts` |
| Over-transfer rejected by CHECK → earlier pending transfer rolled back too | `mysql.spec.ts` |
| Commit persists (still there after reload); audit keeps rolled-back attempts | `mysql.spec.ts` |
| Duplicate pack violates UNIQUE → whole transaction rolled back | `sqlite.spec.ts` |
| Commit and autocommit writes are saved | `sqlite.spec.ts` |
| `abortTransaction` discards a dispatch; `commitTransaction` saves dispatch + incident status | `mongo.spec.ts` |
| Isolation Lens shows pending rows only inside the transaction | `features.spec.ts` |
| Failure injection on each database → ROLLED BACK, before/after identical, timeline BEGIN → op → failed → ROLLBACK | `features.spec.ts` |
| Before/after after a commit shows the added and changed rows | `features.spec.ts` |
| Two users: B never sees A's pending transfer, sees it after A commits | `multiuser.spec.ts` |
| Two users: B refused by SQLite's write lock while A's transaction is open; succeeds after A rolls back | `multiuser.spec.ts` |
| Each dashboard sends requests only to its own API; overview only calls `/health` | `separation.spec.ts` |
| One API down: its dashboard shows Disconnected; the other two keep working | `separation.spec.ts` |
| Abandoned transaction expires after 45 s idle, dashboard shows EXPIRED, audit records it | `zz-expiry.spec.ts` |

## Latest results

Run on 2026-12-08, Windows 11, Node 24, MySQL 8.0.45, SQLite 3.53.2, MongoDB 7 (rs0), Chrome:

| Suite | Result |
|---|---|
| Backend (`npm test`) | 77 / 77 passed |
| Frontend unit (`npm run web:test`) | 21 / 21 passed |
| End-to-end (`npm run web:e2e`) | 21 / 21 passed (two consecutive full runs) |
| Type check + production build (`npm run web:build`) | passed |
| Development databases (`npm run db:verify`) | unchanged; rollback checks passed |

## Known limits of the tests

- The audit trail is written after a transaction ends. If the API process is killed in between,
  the database still rolls the transaction back, but that audit entry is lost. This is documented in
  `docs/API.md` and is not covered by a test.
- Concurrency tests use two clients, not load testing.
- End-to-end tests run in Chrome only.
