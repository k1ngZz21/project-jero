# FindBack · RescueLink · QueueWise

This repository holds three independent web systems for the Database Management System lab exam. Each system has its own database, its own FastAPI backend and its own React frontend. Each one runs real COMMIT and ROLLBACK/ABORT transactions.

| System | What it does | Frontend | API (docs at `/docs`) | Database |
|---|---|---|---|---|
| **FindBack** | Lost and found, with smart item matching | http://localhost:3000 | http://localhost:8001 | MySQL 8 (`findback`) |
| **RescueLink** | Emergency response, with responder recommendation | http://localhost:3001 | http://localhost:8002 | MongoDB 7, replica set `rs0` (`rescuelink`) |
| **QueueWise** | Queue management, with dynamic prioritization | http://localhost:3002 | http://localhost:8003 | SQLite (`queuewise/backend/data/queuewise.db`) |

```
findback/   backend/ (FastAPI, PyMySQL, sql/schema.sql, setup_db.py, tests/)   frontend/ (React)
rescuelink/ backend/ (FastAPI, PyMongo, setup_db.py, tests/)                   frontend/ (React + Leaflet)
queuewise/  backend/ (FastAPI, sqlite3, sql/schema.sql, setup_db.py, tests/)   frontend/ (React)
docs/       DIAGRAMS.md (architecture, ERDs, flowcharts)  COMPLIANCE.md (checklist + test evidence)
```

## Requirements
- Windows, Python 3.12 or newer (tested on 3.14), Node 20 or newer (tested on 24)
- MySQL 8 on port 3306, plus an account that can create databases and users (used once)
- MongoDB 7 on port 27017, running as a replica set. Transactions need a replica set. For a single node: start `mongod` with `--replSet rs0`, then run `rs.initiate()` once in `mongosh`.

## Run
1. Free ports 3000–3002 and 8001–8003. `start-all.bat` refuses to start if any of them is busy.
2. Run `setup-all.bat` once. It installs the Python and npm packages, then creates:
   - MySQL databases `findback` and `findback_test`, plus user `findback_app@localhost` with rights only on those two. It asks for the MySQL admin password and does not store it.
   - MongoDB databases `rescuelink` and `rescuelink_test`, with schema validators and indexes.
   - The SQLite file `queuewise.db`.
   - A `.env` file in each backend, with generated secrets. These files are git-ignored.
   No other database is touched.
3. Run `start-all.bat`. It opens six windows, one per service. Then run `.venv\Scripts\python check-all.py` to confirm all six answer.
4. Run `stop-all.bat` to stop them. It only stops processes started from this folder.

## Demo accounts (seed data)
| System | Account | Password |
|---|---|---|
| FindBack | admin@findback.local (admin) · maria@findback.local · juan@findback.local | Admin@123 · User@1234 |
| RescueLink | admin · dispatch (dispatcher) · reporter | Admin@123 · Dispatch@123 · Report@123 |
| QueueWise | admin · staff | Admin@123 · Staff@123 |

## Transaction demonstrations
Each frontend has a **Transaction demo** page with two buttons. One runs the real operation to COMMIT. The other forces a failure that the database itself raises. The page then shows the step log, the before and after values, and a verification result. The after values are re-read with a new database connection.

| System | Operation | How the forced failure happens |
|---|---|---|
| FindBack | Claim approval | The recovery-log insert references a user that does not exist, so MySQL raises error 1452 (foreign key). |
| RescueLink | Responder assignment | Resource stock is driven below 0, so the `$jsonSchema` validator raises error 121. |
| QueueWise | Serve next customer | A history row with action `'teleported'` fails the SQLite CHECK constraint. |

In each case, the earlier steps of the transaction have already run when the failure hits, and none of them are saved.

## Tests
```
cd findback\backend   && ..\..\.venv\Scripts\python -m pytest -v
cd rescuelink\backend && ..\..\.venv\Scripts\python -m pytest -v
cd queuewise\backend  && ..\..\.venv\Scripts\python -m pytest -v
```
The tests use separate test databases (`findback_test`, `rescuelink_test`, `queuewise_test.db`). Results and gaps are listed in [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

## Security
- Passwords are hashed with bcrypt.
- Login uses JWT bearer tokens, with role checks on each route.
- Pydantic validates all input.
- SQL is always parameterized. MongoDB queries are built from validated fields only.
- Each API allows CORS only from its own frontend.
- Uploads are checked by file content and limited to 5 MB.
- Private claim details are visible to admins only.
- Credentials are read from git-ignored `.env` files and never sent to the browser.

The earlier ReliefNet project is kept on the git branch `reliefnet-archive`.
