"""QueueWise API: Smart Queue Management. Runs on port 8003 and uses SQLite only."""
import sqlite3
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import config, queue_logic as ql
from .db import connect, get_db, one, rows
from .security import create_token, current_user, require_admin, require_staff, verify_password

app = FastAPI(
    title="QueueWise API",
    version="1.0.0",
    description="Smart Queue Management. Database: SQLite (single file). Port 8003.",
)
app.add_middleware(CORSMiddleware, allow_origins=[config.FRONTEND_ORIGIN], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ql.TxFailed)
async def tx_failed(_: Request, exc: ql.TxFailed):
    return JSONResponse(status_code=409, content={"detail": str(exc)})


@app.exception_handler(sqlite3.IntegrityError)
async def integrity(_: Request, exc: sqlite3.IntegrityError):
    return JSONResponse(status_code=409, content={"detail": f"Constraint violated: {exc}"})


@app.exception_handler(sqlite3.OperationalError)
async def operational(_: Request, exc: sqlite3.OperationalError):
    return JSONResponse(status_code=503, content={"detail": f"Database unavailable: {exc}"})


# ---------------------------------------------------------------- request bodies
class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=72)


class TicketIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=30, pattern=r"^[0-9+\- ]*$")
    category_id: int = Field(gt=0)
    priority_type: Literal["none", "senior", "pwd", "pregnant", "emergency"] = "none"


class CategoryIn(BaseModel):
    code: str = Field(min_length=1, max_length=1, pattern="^[A-Z]$")
    name: str = Field(min_length=2, max_length=60)
    avg_service_minutes: float = Field(gt=0, le=240)
    priority_enabled: bool = True
    priority_ratio: int = Field(default=2, ge=1, le=10)
    max_wait_minutes: int = Field(default=30, ge=5, le=240)


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=60)
    avg_service_minutes: float | None = Field(default=None, gt=0, le=240)
    priority_enabled: bool | None = None
    priority_ratio: int | None = Field(default=None, ge=1, le=10)
    max_wait_minutes: int | None = Field(default=None, ge=5, le=240)
    active: bool | None = None


class CounterIn(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    category_id: int | None = Field(default=None, gt=0)
    staff_name: str | None = Field(default=None, max_length=80)


class CounterUpdate(BaseModel):
    status: Literal["open", "closed"] | None = None
    staff_name: str | None = Field(default=None, max_length=80)
    category_id: int | None = Field(default=None, ge=0, description="0 = serve every category")


class DemoIn(BaseModel):
    mode: Literal["commit", "rollback"]
    counter_id: int = Field(gt=0)


# ---------------------------------------------------------------- system / auth
@app.get("/api/health", tags=["system"])
def health():
    base = {"service": "queuewise-api", "api_port": 8003, "database": "SQLite", "file": config.DB_PATH.name}
    if not config.DB_PATH.exists():
        return JSONResponse(status_code=503, content={**base, "status": "unavailable",
                                                      "error": "Database file missing", "hint": "Run: python setup_db.py"})
    conn = connect()
    try:
        version = conn.execute("SELECT sqlite_version()").fetchone()[0]
        n = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchone()[0]
        return {**base, "status": "ok", "version": version, "tables": n}
    finally:
        conn.close()


DB_TABLES = ["customers", "service_categories", "service_counters", "queue_tickets", "queue_history",
             "service_statistics", "staff_users"]
SECRET_COLUMNS = {"password_hash"}


@app.get("/api/database", tags=["system"])
def database_view(limit: int = Query(10, ge=1, le=50), _staff=Depends(require_staff), conn=Depends(get_db)):
    """Read-only view of the live SQLite tables (staff/admin). Password hashes are never returned."""
    tables = []
    for t in DB_TABLES:  # fixed list, never taken from the request
        cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({t})").fetchall()]
        shown = [c for c in cols if c not in SECRET_COLUMNS]
        tables.append({"name": t, "rows_total": conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0],
                       "columns": shown, "hidden_columns": sorted(set(cols) & SECRET_COLUMNS),
                       "rows": rows(conn.execute(f"SELECT {', '.join(shown)} FROM {t} ORDER BY id DESC LIMIT ?", (limit,)))})
    return {"database": "SQLite", "version": conn.execute("SELECT sqlite_version()").fetchone()[0],
            "schema": str(config.DB_PATH.relative_to(config.DB_PATH.parent.parent)),
            "size_kb": round(config.DB_PATH.stat().st_size / 1024, 1),
            "journal_mode": conn.execute("PRAGMA journal_mode").fetchone()[0],
            "foreign_keys": bool(conn.execute("PRAGMA foreign_keys").fetchone()[0]), "tables": tables}


@app.post("/api/auth/login", tags=["auth"])
def login(body: LoginIn, conn=Depends(get_db)):
    u = one(conn.execute("SELECT * FROM staff_users WHERE username=?", (body.username.lower(),)))
    if not u or not verify_password(body.password, u["password_hash"]):
        raise HTTPException(401, "Wrong username or password")
    return {"token": create_token(u["id"], u["role"], u["full_name"]),
            "user": {"id": u["id"], "username": u["username"], "full_name": u["full_name"], "role": u["role"]}}


@app.get("/api/auth/me", tags=["auth"])
def me(user=Depends(current_user)):
    return user


# ---------------------------------------------------------------- categories (priority rules)
@app.get("/api/categories", tags=["categories"])
def list_categories(conn=Depends(get_db)):
    return rows(conn.execute("SELECT * FROM service_categories ORDER BY code"))


@app.post("/api/categories", status_code=201, tags=["categories"])
def create_category(body: CategoryIn, _admin=Depends(require_admin), conn=Depends(get_db)):
    cur = conn.execute("INSERT INTO service_categories (code, name, avg_service_minutes, priority_enabled, "
                       "priority_ratio, max_wait_minutes) VALUES (?,?,?,?,?,?)",
                       (body.code, body.name, body.avg_service_minutes, int(body.priority_enabled),
                        body.priority_ratio, body.max_wait_minutes))
    return one(conn.execute("SELECT * FROM service_categories WHERE id=?", (cur.lastrowid,)))


@app.patch("/api/categories/{category_id}", tags=["categories"])
def update_category(category_id: int, body: CategoryUpdate, _admin=Depends(require_admin), conn=Depends(get_db)):
    if not one(conn.execute("SELECT id FROM service_categories WHERE id=?", (category_id,))):
        raise HTTPException(404, "Category not found")
    fields = {k: (int(v) if isinstance(v, bool) else v) for k, v in body.model_dump(exclude_none=True).items()}
    if not fields:
        raise HTTPException(422, "Nothing to update")
    conn.execute(f"UPDATE service_categories SET {', '.join(f'{k}=?' for k in fields)} WHERE id=?",
                 (*fields.values(), category_id))
    return one(conn.execute("SELECT * FROM service_categories WHERE id=?", (category_id,)))


@app.delete("/api/categories/{category_id}", status_code=204, tags=["categories"])
def delete_category(category_id: int, _admin=Depends(require_admin), conn=Depends(get_db)):
    if one(conn.execute("SELECT id FROM queue_tickets WHERE category_id=? LIMIT 1", (category_id,))):
        raise HTTPException(409, "Tickets exist for this category; deactivate it instead")
    if conn.execute("DELETE FROM service_categories WHERE id=?", (category_id,)).rowcount == 0:
        raise HTTPException(404, "Category not found")


# ---------------------------------------------------------------- counters
COUNTER_SQL = ("SELECT s.*, c.name AS category, t.ticket_number AS now_serving, t.queue_type AS now_serving_type "
               "FROM service_counters s LEFT JOIN service_categories c ON c.id=s.category_id "
               "LEFT JOIN queue_tickets t ON t.id=s.current_ticket_id")


@app.get("/api/counters", tags=["counters"])
def list_counters(conn=Depends(get_db)):
    return rows(conn.execute(COUNTER_SQL + " ORDER BY s.name"))


@app.post("/api/counters", status_code=201, tags=["counters"])
def create_counter(body: CounterIn, _admin=Depends(require_admin), conn=Depends(get_db)):
    cur = conn.execute("INSERT INTO service_counters (name, category_id, staff_name) VALUES (?,?,?)",
                       (body.name, body.category_id, body.staff_name))
    return one(conn.execute(COUNTER_SQL + " WHERE s.id=?", (cur.lastrowid,)))


@app.patch("/api/counters/{counter_id}", tags=["counters"])
def update_counter(counter_id: int, body: CounterUpdate, _staff=Depends(require_staff), conn=Depends(get_db)):
    c = one(conn.execute("SELECT * FROM service_counters WHERE id=?", (counter_id,)))
    if not c:
        raise HTTPException(404, "Counter not found")
    fields = body.model_dump(exclude_none=True)
    if "category_id" in fields and fields["category_id"] == 0:
        fields["category_id"] = None
    if fields.get("status") == "closed" and c["current_ticket_id"]:
        raise HTTPException(409, "Finish or skip the current ticket before closing the counter")
    if not fields:
        raise HTTPException(422, "Nothing to update")
    conn.execute(f"UPDATE service_counters SET {', '.join(f'{k}=?' for k in fields)} WHERE id=?",
                 (*fields.values(), counter_id))
    return one(conn.execute(COUNTER_SQL + " WHERE s.id=?", (counter_id,)))


@app.delete("/api/counters/{counter_id}", status_code=204, tags=["counters"])
def delete_counter(counter_id: int, _admin=Depends(require_admin), conn=Depends(get_db)):
    if one(conn.execute("SELECT id FROM queue_history WHERE counter_id=? LIMIT 1", (counter_id,))):
        raise HTTPException(409, "Counter has service history; close it instead")
    if conn.execute("DELETE FROM service_counters WHERE id=?", (counter_id,)).rowcount == 0:
        raise HTTPException(404, "Counter not found")


@app.post("/api/counters/{counter_id}/serve-next", tags=["queue"])
def serve_next(counter_id: int, _staff=Depends(require_staff), conn=Depends(get_db)):
    result = ql.serve_next(conn, counter_id)
    if result["status"] != "committed":
        raise HTTPException(409, detail=result)
    return result


# ---------------------------------------------------------------- tickets
TICKET_SQL = ("SELECT t.*, c.code, c.name AS category, u.name AS customer_name, u.priority_type, "
              "s.name AS counter_name FROM queue_tickets t JOIN service_categories c ON c.id=t.category_id "
              "JOIN customers u ON u.id=t.customer_id LEFT JOIN service_counters s ON s.id=t.counter_id")


@app.post("/api/tickets", status_code=201, tags=["tickets"])
def issue_ticket(body: TicketIn, conn=Depends(get_db)):
    """Kiosk endpoint: no login needed."""
    conn.execute("BEGIN IMMEDIATE")
    cat = one(conn.execute("SELECT * FROM service_categories WHERE id=? AND active=1", (body.category_id,)))
    if not cat:
        raise HTTPException(422, "Unknown or inactive service category")
    customer = one(conn.execute("SELECT id FROM customers WHERE phone=? AND name=?", (body.phone, body.name))) \
        if body.phone else None
    if customer:
        conn.execute("UPDATE customers SET priority_type=? WHERE id=?", (body.priority_type, customer["id"]))
        cid = customer["id"]
    else:
        cid = conn.execute("INSERT INTO customers (name, phone, priority_type) VALUES (?,?,?)",
                           (body.name, body.phone, body.priority_type)).lastrowid
    queue_type = "priority" if body.priority_type != "none" and cat["priority_enabled"] else "standard"
    n = one(conn.execute("SELECT COUNT(*) n FROM queue_tickets WHERE category_id=? AND service_date=?",
                         (cat["id"], ql.today())))["n"] + 1
    number = f"{cat['code']}-{n:03d}"
    tid = conn.execute("INSERT INTO queue_tickets (ticket_number, customer_id, category_id, queue_type, issued_at) "
                       "VALUES (?,?,?,?,?)", (number, cid, cat["id"], queue_type, ql.now_s())).lastrowid
    conn.execute("INSERT INTO queue_history (ticket_id, action, note) VALUES (?,'issued',?)",
                 (tid, f"{queue_type} queue ({body.priority_type})"))
    ql._bump_stats(conn, cat["id"], tickets_issued=1)
    conn.execute("COMMIT")
    return get_ticket(tid, conn)


@app.get("/api/tickets/{ticket_id}", tags=["tickets"])
def get_ticket(ticket_id: int, conn=Depends(get_db)):
    t = one(conn.execute(TICKET_SQL + " WHERE t.id=?", (ticket_id,)))
    if not t:
        raise HTTPException(404, "Ticket not found")
    t.pop("customer_name")  # the public ticket view does not show the customer's name
    if t["status"] == "waiting":
        t["wait"] = ql.estimate_wait(conn, t)
    return t


@app.get("/api/tickets", tags=["tickets"])
def list_tickets(status: str | None = Query(None, pattern="^(waiting|serving|served|skipped|cancelled)$"),
                 date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
                 _staff=Depends(require_staff), conn=Depends(get_db)):
    sql, args = TICKET_SQL + " WHERE t.service_date=?", [date or ql.today()]
    if status:
        sql += " AND t.status=?"
        args.append(status)
    return rows(conn.execute(sql + " ORDER BY t.issued_at DESC, t.id DESC", args))


@app.post("/api/tickets/{ticket_id}/{action}", tags=["tickets"])
def ticket_action(ticket_id: int, action: Literal["skip", "recall", "cancel", "complete"],
                  _staff=Depends(require_staff), conn=Depends(get_db)):
    return ql.ticket_action(conn, ticket_id, action)


@app.delete("/api/tickets/{ticket_id}", status_code=204, tags=["tickets"])
def delete_ticket(ticket_id: int, _admin=Depends(require_admin), conn=Depends(get_db)):
    """Only a cancelled ticket with no service record can be removed."""
    t = one(conn.execute("SELECT status FROM queue_tickets WHERE id=?", (ticket_id,)))
    if not t:
        raise HTTPException(404, "Ticket not found")
    if t["status"] != "cancelled":
        raise HTTPException(409, "Only cancelled tickets can be deleted")
    conn.execute("BEGIN")
    conn.execute("DELETE FROM queue_history WHERE ticket_id=?", (ticket_id,))
    conn.execute("DELETE FROM queue_tickets WHERE id=?", (ticket_id,))
    conn.execute("COMMIT")


# ---------------------------------------------------------------- display board, history, statistics
@app.get("/api/queue", tags=["queue"])
def queue_board(conn=Depends(get_db)):
    """Public display: who is being served where, and the expected order of everyone waiting."""
    order = ql.predicted_order(conn)
    for i, t in enumerate(order):
        t["position"] = i + 1
        t["minutes_waiting"] = round(ql.minutes_since(t["issued_at"]))
        t.pop("customer_id", None)
    return {
        "counters": rows(conn.execute(COUNTER_SQL + " ORDER BY s.name")),
        "waiting": order,
        "categories": rows(conn.execute(
            "SELECT c.id, c.code, c.name, c.avg_service_minutes, c.priority_enabled, c.priority_ratio, c.max_wait_minutes, "
            "(SELECT COUNT(*) FROM queue_tickets t WHERE t.category_id=c.id AND t.status='waiting' AND t.service_date=?) waiting "
            "FROM service_categories c WHERE c.active=1 ORDER BY c.code", (ql.today(),))),
        "rules": [
            "1. A standard ticket that has waited longer than its category's limit is served next (no one waits forever).",
            "2. Otherwise priority tickets (senior, PWD, pregnant, emergency) go first, up to the category's ratio in a row.",
            "3. After that many priority tickets, the next standard ticket is served.",
            "4. Within each group: first come, first served.",
        ],
    }


@app.get("/api/history", tags=["history"])
def history(date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), ticket_id: int | None = None,
            _staff=Depends(require_staff), conn=Depends(get_db)):
    sql = ("SELECT h.*, t.ticket_number, t.queue_type, s.name AS counter_name FROM queue_history h "
           "JOIN queue_tickets t ON t.id=h.ticket_id LEFT JOIN service_counters s ON s.id=h.counter_id")
    if ticket_id:
        return rows(conn.execute(sql + " WHERE h.ticket_id=? ORDER BY h.id", (ticket_id,)))
    return rows(conn.execute(sql + " WHERE t.service_date=? ORDER BY h.id DESC LIMIT 300", (date or ql.today(),)))


@app.get("/api/statistics", tags=["history"])
def statistics(date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), conn=Depends(get_db)):
    day = date or ql.today()
    per = rows(conn.execute(
        "SELECT c.code, c.name, s.tickets_issued, s.tickets_served, s.tickets_skipped, s.tickets_cancelled, "
        "s.total_wait_seconds, s.total_service_seconds FROM service_statistics s "
        "JOIN service_categories c ON c.id=s.category_id WHERE s.service_date=? ORDER BY c.code", (day,)))
    for r in per:
        called = r["tickets_served"] + r["tickets_skipped"]
        r["avg_wait_minutes"] = round(r["total_wait_seconds"] / 60 / called, 1) if called else None
        r["avg_service_minutes"] = round(r["total_service_seconds"] / 60 / r["tickets_served"], 1) if r["tickets_served"] else None
    totals = {k: sum(r[k] for r in per) for k in ("tickets_issued", "tickets_served", "tickets_skipped", "tickets_cancelled")}
    days = rows(conn.execute("SELECT service_date, SUM(tickets_issued) issued, SUM(tickets_served) served "
                             "FROM service_statistics GROUP BY service_date ORDER BY service_date DESC LIMIT 7"))
    return {"date": day, "per_category": per, "totals": totals, "last_7_days": days}


# ---------------------------------------------------------------- transaction demonstration
@app.post("/api/transactions/demo", tags=["transactions"])
def tx_demo(body: DemoIn, _staff=Depends(require_staff), conn=Depends(get_db)):
    """Runs the real serve-next transaction. mode=rollback forces a CHECK-constraint failure at the history insert."""
    counter = one(conn.execute("SELECT * FROM service_counters WHERE id=?", (body.counter_id,)))
    if not counter:
        raise HTTPException(404, "Counter not found")
    if counter["status"] != "open":
        raise HTTPException(409, "Open the counter first")
    if not ql.waiting_for_counter(conn, counter):
        raise HTTPException(409, "No tickets are waiting for this counter. Issue a ticket first.")
    before = ql.snapshot(body.counter_id)
    result = ql.serve_next(conn, body.counter_id, fail_at="history" if body.mode == "rollback" else None)
    after = ql.snapshot(body.counter_id)
    changed = {k: {"before": before[k], "after": after[k]} for k in before if before[k] != after[k]}
    return {
        "database": "SQLite",
        "operation": "Serve the next customer",
        "mode": body.mode,
        "counter": counter["name"],
        **result,
        "before": before,
        "after": after,
        "changed_fields": changed,
        "verified": (result["status"] == "committed" and bool(changed))
                    or (result["status"] == "rolled_back" and not changed),
        "verification_note": "Before/after values were read with a new SQLite connection after the transaction ended.",
    }
