"""FindBack API: Lost and Found Management. Runs on port 8001 and uses MySQL only."""
import secrets
from datetime import date

import pymysql
from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config, matching, transactions
from .db import connect, get_db
from .schemas import (ClaimIn, DemoIn, FoundIn, FoundUpdate, LoginIn, LostIn, LostUpdate,
                      RegisterIn, ReviewIn)
from .security import create_token, current_user, hash_password, require_admin, verify_password

app = FastAPI(
    title="FindBack API",
    version="1.0.0",
    description="Lost and Found Management System. Database: MySQL (InnoDB). Port 8001.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[config.FRONTEND_ORIGIN],  # only the FindBack frontend may call this API
    allow_methods=["*"],
    allow_headers=["*"],
)
config.UPLOAD_DIR.mkdir(exist_ok=True)
app.mount("/uploads", StaticFiles(directory=config.UPLOAD_DIR), name="uploads")


@app.exception_handler(pymysql.OperationalError)
async def db_down(_: Request, exc: pymysql.OperationalError):
    return JSONResponse(status_code=503, content={"detail": "Database unavailable", "code": exc.args[0]})


@app.exception_handler(pymysql.IntegrityError)
async def integrity(_: Request, exc: pymysql.IntegrityError):
    return JSONResponse(status_code=409, content={"detail": f"Constraint violated: {exc.args[1]}"})


# ---------------------------------------------------------------- helpers
PUBLIC_LOST = "l.id, l.category_id, c.name AS category, l.title, l.description, l.color, l.location, " \
              "l.date_lost, l.photo_path, l.status, l.created_at"
PUBLIC_FOUND = "f.id, f.category_id, c.name AS category, f.title, f.description, f.color, f.location, " \
               "f.date_found, f.photo_path, f.status, f.created_at"


def _one(conn, sql: str, args=()) -> dict | None:
    with conn.cursor() as cur:
        cur.execute(sql, args)
        return cur.fetchone()


def _all(conn, sql: str, args=()) -> list[dict]:
    with conn.cursor() as cur:
        cur.execute(sql, args)
        return list(cur.fetchall())


def _exec(conn, sql: str, args=()) -> int:
    with conn.cursor() as cur:
        cur.execute(sql, args)
        return cur.lastrowid


def _owner_or_admin(row: dict | None, user: dict, what: str) -> dict:
    if not row:
        raise HTTPException(404, f"{what} not found")
    if row["user_id"] != user["id"] and user["role"] != "admin":
        raise HTTPException(403, f"Only the reporter or an admin can change this {what.lower()}")
    return row


def _check_category(conn, category_id: int) -> None:
    if not _one(conn, "SELECT id FROM item_categories WHERE id=%s", (category_id,)):
        raise HTTPException(422, "Unknown category_id")


def _search(base: str, alias: str, q, category_id, item_status, color, location):
    where, args = [], []
    if q:
        where.append(f"({alias}.title LIKE %s OR {alias}.description LIKE %s)")
        args += [f"%{q}%", f"%{q}%"]
    if category_id:
        where.append(f"{alias}.category_id=%s")
        args.append(category_id)
    if item_status:
        where.append(f"{alias}.status=%s")
        args.append(item_status)
    if color:
        where.append(f"{alias}.color=%s")
        args.append(color)
    if location:
        where.append(f"{alias}.location LIKE %s")
        args.append(f"%{location}%")
    sql = base + (" WHERE " + " AND ".join(where) if where else "") + f" ORDER BY {alias}.created_at DESC, {alias}.id DESC LIMIT 200"
    return sql, args


# ---------------------------------------------------------------- health / auth
@app.get("/api/health", tags=["system"])
def health():
    """Never fails silently: if MySQL or the schema is missing, it says so with a 503."""
    base = {"service": "findback-api", "api_port": 8001, "database": "MySQL",
            "host": f"{config.MYSQL_HOST}:{config.MYSQL_PORT}", "schema": config.MYSQL_DATABASE}
    try:
        conn = connect()
    except pymysql.MySQLError as exc:
        hint = "Run: python setup_db.py --use-env-account" if exc.args and exc.args[0] == 1049 else None
        return JSONResponse(status_code=503, content={**base, "status": "unavailable",
                                                      "error": f"MySQL {exc.args[0]}: {exc.args[1]}", "hint": hint})
    try:
        row = _one(conn, "SELECT VERSION() AS v, (SELECT COUNT(*) FROM information_schema.tables "
                         "WHERE table_schema=DATABASE()) AS tables_n")
        return {**base, "status": "ok", "version": row["v"], "tables": row["tables_n"]}
    finally:
        conn.close()


DB_TABLES = ["users", "item_categories", "lost_items", "found_items", "item_claims", "item_recovery_logs"]
SECRET_COLUMNS = {"password_hash"}


@app.get("/api/database", tags=["system"])
def database_view(limit: int = Query(10, ge=1, le=50), _admin=Depends(require_admin), conn=Depends(get_db)):
    """Read-only view of the live MySQL tables (admin only). Password hashes are never returned."""
    tables = []
    for t in DB_TABLES:  # fixed list, never taken from the request
        cols = [c["COLUMN_NAME"] for c in _all(conn, "SELECT COLUMN_NAME FROM information_schema.columns "
                                                      "WHERE table_schema=DATABASE() AND table_name=%s "
                                                      "ORDER BY ORDINAL_POSITION", (t,))]
        shown = [c for c in cols if c not in SECRET_COLUMNS]
        rows = _all(conn, f"SELECT {', '.join(f'`{c}`' for c in shown)} FROM `{t}` ORDER BY id DESC LIMIT %s", (limit,))
        tables.append({"name": t, "rows_total": _one(conn, f"SELECT COUNT(*) n FROM `{t}`")["n"],
                       "columns": shown, "hidden_columns": sorted(set(cols) & SECRET_COLUMNS), "rows": rows})
    meta = _one(conn, "SELECT VERSION() v, DATABASE() db, CURRENT_USER() u, @@transaction_isolation iso")
    return {"database": "MySQL", "version": meta["v"], "schema": meta["db"], "connected_as": meta["u"],
            "isolation": meta["iso"], "engine": "InnoDB", "tables": tables}


@app.post("/api/auth/register", status_code=201, tags=["auth"])
def register(body: RegisterIn, conn=Depends(get_db)):
    if _one(conn, "SELECT id FROM users WHERE email=%s", (body.email,)):
        raise HTTPException(409, "Email already registered")
    uid = _exec(conn, "INSERT INTO users (full_name, email, phone, password_hash) VALUES (%s,%s,%s,%s)",
                (body.full_name, body.email, body.phone, hash_password(body.password)))
    conn.commit()
    return {"token": create_token(uid, "user", body.full_name),
            "user": {"id": uid, "full_name": body.full_name, "email": body.email, "role": "user"}}


@app.post("/api/auth/login", tags=["auth"])
def login(body: LoginIn, conn=Depends(get_db)):
    row = _one(conn, "SELECT * FROM users WHERE email=%s", (body.email,))
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(401, "Wrong email or password")
    return {"token": create_token(row["id"], row["role"], row["full_name"]),
            "user": {"id": row["id"], "full_name": row["full_name"], "email": row["email"], "role": row["role"]}}


@app.get("/api/auth/me", tags=["auth"])
def me(user=Depends(current_user), conn=Depends(get_db)):
    row = _one(conn, "SELECT id, full_name, email, phone, role, created_at FROM users WHERE id=%s", (user["id"],))
    if not row:
        raise HTTPException(401, "User no longer exists")
    return row


@app.get("/api/categories", tags=["items"])
def categories(conn=Depends(get_db)):
    return _all(conn, "SELECT id, name, description FROM item_categories ORDER BY name")


# ---------------------------------------------------------------- lost items
@app.get("/api/lost", tags=["lost items"])
def list_lost(q: str | None = Query(None, max_length=80), category_id: int | None = None,
              status_: str | None = Query(None, alias="status", pattern="^(open|recovered|closed)$"),
              color: str | None = Query(None, max_length=40), location: str | None = Query(None, max_length=80),
              conn=Depends(get_db)):
    sql, args = _search(f"SELECT {PUBLIC_LOST} FROM lost_items l JOIN item_categories c ON c.id=l.category_id",
                        "l", q, category_id, status_, color, location)
    return _all(conn, sql, args)


@app.get("/api/lost/{item_id}", tags=["lost items"])
def get_lost(item_id: int, conn=Depends(get_db)):
    row = _one(conn, f"SELECT {PUBLIC_LOST} FROM lost_items l JOIN item_categories c ON c.id=l.category_id "
                     "WHERE l.id=%s", (item_id,))
    if not row:
        raise HTTPException(404, "Lost report not found")
    return row


@app.post("/api/lost", status_code=201, tags=["lost items"])
def create_lost(body: LostIn, user=Depends(current_user), conn=Depends(get_db)):
    _check_category(conn, body.category_id)
    new_id = _exec(conn, "INSERT INTO lost_items (user_id, category_id, title, description, color, location, date_lost) "
                         "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                   (user["id"], body.category_id, body.title, body.description, body.color, body.location, body.date_lost))
    conn.commit()
    return get_lost(new_id, conn)


@app.patch("/api/lost/{item_id}", tags=["lost items"])
def update_lost(item_id: int, body: LostUpdate, user=Depends(current_user), conn=Depends(get_db)):
    _owner_or_admin(_one(conn, "SELECT user_id FROM lost_items WHERE id=%s", (item_id,)), user, "Lost report")
    fields = body.model_dump(exclude_none=True)
    if not fields:
        raise HTTPException(422, "Nothing to update")
    sets = ", ".join(f"{k}=%s" for k in fields)  # keys come from the Pydantic model, never from the client
    _exec(conn, f"UPDATE lost_items SET {sets} WHERE id=%s", (*fields.values(), item_id))
    conn.commit()
    return get_lost(item_id, conn)


@app.delete("/api/lost/{item_id}", status_code=204, tags=["lost items"])
def delete_lost(item_id: int, user=Depends(current_user), conn=Depends(get_db)):
    _owner_or_admin(_one(conn, "SELECT user_id FROM lost_items WHERE id=%s", (item_id,)), user, "Lost report")
    if _one(conn, "SELECT id FROM item_claims WHERE lost_item_id=%s LIMIT 1", (item_id,)):
        raise HTTPException(409, "A claim references this report; close it instead of deleting")
    _exec(conn, "DELETE FROM lost_items WHERE id=%s", (item_id,))
    conn.commit()


@app.get("/api/lost/{item_id}/matches", tags=["matching"])
def lost_matches(item_id: int, conn=Depends(get_db)):
    lost = _one(conn, "SELECT * FROM lost_items WHERE id=%s", (item_id,))
    if not lost:
        raise HTTPException(404, "Lost report not found")
    found = _all(conn, f"SELECT {PUBLIC_FOUND} FROM found_items f JOIN item_categories c ON c.id=f.category_id "
                       "WHERE f.status IN ('available','claim_pending')")
    return {
        "lost_item_id": item_id,
        "notice": "Match scores are estimates based on category, color, keywords, location and date. "
                  "They are not proof of ownership.",
        "weights": matching.WEIGHTS,
        "matches": matching.rank(lost, found),
    }


# ---------------------------------------------------------------- found items
@app.get("/api/found", tags=["found items"])
def list_found(q: str | None = Query(None, max_length=80), category_id: int | None = None,
               status_: str | None = Query(None, alias="status", pattern="^(available|claim_pending|claimed|returned)$"),
               color: str | None = Query(None, max_length=40), location: str | None = Query(None, max_length=80),
               conn=Depends(get_db)):
    sql, args = _search(f"SELECT {PUBLIC_FOUND} FROM found_items f JOIN item_categories c ON c.id=f.category_id",
                        "f", q, category_id, status_, color, location)
    return _all(conn, sql, args)


@app.get("/api/found/{item_id}", tags=["found items"])
def get_found(item_id: int, conn=Depends(get_db)):
    row = _one(conn, f"SELECT {PUBLIC_FOUND} FROM found_items f JOIN item_categories c ON c.id=f.category_id "
                     "WHERE f.id=%s", (item_id,))
    if not row:
        raise HTTPException(404, "Found report not found")
    return row


@app.post("/api/found", status_code=201, tags=["found items"])
def create_found(body: FoundIn, user=Depends(current_user), conn=Depends(get_db)):
    _check_category(conn, body.category_id)
    new_id = _exec(conn, "INSERT INTO found_items (user_id, category_id, title, description, color, location, "
                         "date_found, hidden_details, storage_location) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                   (user["id"], body.category_id, body.title, body.description, body.color, body.location,
                    body.date_found, body.hidden_details, body.storage_location))
    conn.commit()
    return get_found(new_id, conn)


@app.patch("/api/found/{item_id}", tags=["found items"])
def update_found(item_id: int, body: FoundUpdate, user=Depends(current_user), conn=Depends(get_db)):
    row = _owner_or_admin(_one(conn, "SELECT user_id, status FROM found_items WHERE id=%s", (item_id,)), user, "Found report")
    fields = body.model_dump(exclude_none=True)
    if not fields:
        raise HTTPException(422, "Nothing to update")
    if fields.get("status") == "returned":
        if user["role"] != "admin":
            raise HTTPException(403, "Only an admin can mark an item as returned")
        if row["status"] != "claimed":
            raise HTTPException(409, "Only a claimed item can be marked returned")
    sets = ", ".join(f"{k}=%s" for k in fields)
    _exec(conn, f"UPDATE found_items SET {sets} WHERE id=%s", (*fields.values(), item_id))
    if fields.get("status") == "returned":
        _exec(conn, "INSERT INTO item_recovery_logs (found_item_id, action, performed_by, notes) "
                    "VALUES (%s,'item_returned',%s,'Handed over to verified owner')", (item_id, user["id"]))
    conn.commit()
    return get_found(item_id, conn)


@app.delete("/api/found/{item_id}", status_code=204, tags=["found items"])
def delete_found(item_id: int, user=Depends(current_user), conn=Depends(get_db)):
    _owner_or_admin(_one(conn, "SELECT user_id FROM found_items WHERE id=%s", (item_id,)), user, "Found report")
    if _one(conn, "SELECT id FROM item_claims WHERE found_item_id=%s LIMIT 1", (item_id,)):
        raise HTTPException(409, "Claims exist for this item; it cannot be deleted")
    _exec(conn, "DELETE FROM found_items WHERE id=%s", (item_id,))
    conn.commit()


@app.get("/api/found/{item_id}/private", tags=["found items"])
def found_private(item_id: int, user=Depends(current_user), conn=Depends(get_db)):
    """Hidden details and storage location: finder or admin only."""
    row = _one(conn, "SELECT user_id, hidden_details, storage_location FROM found_items WHERE id=%s", (item_id,))
    _owner_or_admin(row, user, "Found report")
    return {"hidden_details": row["hidden_details"], "storage_location": row["storage_location"]}


# ---------------------------------------------------------------- photo upload
_SIGNATURES = {b"\xff\xd8\xff": ".jpg", b"\x89PNG\r\n\x1a\n": ".png", b"GIF87a": ".gif", b"GIF89a": ".gif"}


def _image_ext(head: bytes) -> str | None:
    for sig, ext in _SIGNATURES.items():
        if head.startswith(sig):
            return ext
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    return None


@app.post("/api/{kind}/{item_id}/photo", tags=["items"])
async def upload_photo(kind: str, item_id: int, file: UploadFile = File(...),
                       user=Depends(current_user), conn=Depends(get_db)):
    if kind not in ("lost", "found"):
        raise HTTPException(404, "Unknown item type")
    table = "lost_items" if kind == "lost" else "found_items"
    _owner_or_admin(_one(conn, f"SELECT user_id FROM {table} WHERE id=%s", (item_id,)), user, "Report")
    data = await file.read(config.MAX_UPLOAD_BYTES + 1)
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Photo is larger than 5 MB")
    ext = _image_ext(data[:16])
    if not ext:  # checked by file content, not by the name or Content-Type the client sends
        raise HTTPException(415, "Only JPEG, PNG, GIF or WEBP images are accepted")
    name = f"{kind}-{item_id}-{secrets.token_hex(8)}{ext}"
    (config.UPLOAD_DIR / name).write_bytes(data)
    _exec(conn, f"UPDATE {table} SET photo_path=%s WHERE id=%s", (f"/uploads/{name}", item_id))
    conn.commit()
    return {"photo_path": f"/uploads/{name}"}


# ---------------------------------------------------------------- claims
@app.post("/api/claims", status_code=201, tags=["claims"])
def create_claim(body: ClaimIn, user=Depends(current_user), conn=Depends(get_db)):
    conn.begin()
    item = _one(conn, "SELECT id, user_id, status FROM found_items WHERE id=%s FOR UPDATE", (body.found_item_id,))
    if not item:
        raise HTTPException(404, "Found item not found")
    if item["status"] not in ("available", "claim_pending"):
        raise HTTPException(409, f"Item is already {item['status']}")
    if item["user_id"] == user["id"]:
        raise HTTPException(409, "You reported finding this item; you cannot claim it")
    if body.lost_item_id:
        lost = _one(conn, "SELECT user_id FROM lost_items WHERE id=%s", (body.lost_item_id,))
        if not lost or lost["user_id"] != user["id"]:
            raise HTTPException(422, "lost_item_id must be one of your own lost reports")
    if _one(conn, "SELECT id FROM item_claims WHERE found_item_id=%s AND claimant_id=%s AND status='pending'",
            (body.found_item_id, user["id"])):
        raise HTTPException(409, "You already have a pending claim on this item")
    cid = _exec(conn, "INSERT INTO item_claims (found_item_id, lost_item_id, claimant_id, verification_details) "
                      "VALUES (%s,%s,%s,%s)", (body.found_item_id, body.lost_item_id, user["id"], body.verification_details))
    _exec(conn, "UPDATE found_items SET status='claim_pending' WHERE id=%s", (body.found_item_id,))
    _exec(conn, "INSERT INTO item_recovery_logs (found_item_id, claim_id, action, performed_by) "
                "VALUES (%s,%s,'claim_submitted',%s)", (body.found_item_id, cid, user["id"]))
    conn.commit()
    return {"id": cid, "status": "pending"}


@app.get("/api/claims/mine", tags=["claims"])
def my_claims(user=Depends(current_user), conn=Depends(get_db)):
    return _all(conn, "SELECT k.id, k.found_item_id, f.title AS item_title, k.lost_item_id, k.status, "
                      "k.review_note, k.created_at, k.reviewed_at FROM item_claims k "
                      "JOIN found_items f ON f.id=k.found_item_id WHERE k.claimant_id=%s ORDER BY k.id DESC", (user["id"],))


@app.get("/api/claims", tags=["claims"])
def all_claims(status_: str | None = Query(None, alias="status", pattern="^(pending|approved|rejected)$"),
               _admin=Depends(require_admin), conn=Depends(get_db)):
    """Admin review queue. Includes private verification data, so it is admin-only."""
    sql = ("SELECT k.id, k.status, k.verification_details, k.review_note, k.created_at, k.reviewed_at, "
           "k.found_item_id, f.title AS item_title, f.status AS item_status, f.hidden_details, "
           "k.lost_item_id, u.full_name AS claimant_name, u.email AS claimant_email "
           "FROM item_claims k JOIN found_items f ON f.id=k.found_item_id JOIN users u ON u.id=k.claimant_id")
    args = []
    if status_:
        sql += " WHERE k.status=%s"
        args.append(status_)
    return _all(conn, sql + " ORDER BY k.id DESC", args)


@app.post("/api/claims/{claim_id}/approve", tags=["claims"])
def approve(claim_id: int, body: ReviewIn, admin=Depends(require_admin), conn=Depends(get_db)):
    if not body.verification_confirmed:
        raise HTTPException(422, "Ownership verification must be confirmed before an item is released")
    result = transactions.approve_claim(conn, claim_id, admin["id"], body.note)
    if result["status"] != "committed":
        raise HTTPException(409, detail=result)
    return result


@app.post("/api/claims/{claim_id}/reject", tags=["claims"])
def reject(claim_id: int, body: ReviewIn, admin=Depends(require_admin), conn=Depends(get_db)):
    result = transactions.reject_claim(conn, claim_id, admin["id"], body.note)
    if result["status"] != "committed":
        raise HTTPException(409, detail=result)
    return result


@app.delete("/api/claims/{claim_id}", status_code=204, tags=["claims"])
def withdraw_claim(claim_id: int, user=Depends(current_user), conn=Depends(get_db)):
    row = _one(conn, "SELECT claimant_id, status, found_item_id FROM item_claims WHERE id=%s", (claim_id,))
    if not row or row["claimant_id"] != user["id"]:
        raise HTTPException(404, "Claim not found")
    if row["status"] != "pending":
        raise HTTPException(409, "Only a pending claim can be withdrawn")
    # Kept as a rejected row (not deleted) so the recovery log stays complete.
    _exec(conn, "UPDATE item_claims SET status='rejected', reviewed_at=NOW(), review_note='Withdrawn by claimant' "
                "WHERE id=%s", (claim_id,))
    if _one(conn, "SELECT COUNT(*) n FROM item_claims WHERE found_item_id=%s AND status='pending'",
            (row["found_item_id"],))["n"] == 0:
        _exec(conn, "UPDATE found_items SET status='available' WHERE id=%s AND status='claim_pending'",
              (row["found_item_id"],))
    _exec(conn, "INSERT INTO item_recovery_logs (found_item_id, claim_id, action, performed_by) "
                "VALUES (%s,%s,'claim_withdrawn',%s)", (row["found_item_id"], claim_id, user["id"]))
    conn.commit()


# ---------------------------------------------------------------- history, logs, stats
@app.get("/api/history", tags=["history"])
def history(user=Depends(current_user), conn=Depends(get_db)):
    lost = _all(conn, f"SELECT {PUBLIC_LOST} FROM lost_items l JOIN item_categories c ON c.id=l.category_id "
                      "WHERE l.user_id=%s ORDER BY l.id DESC", (user["id"],))
    found = _all(conn, f"SELECT {PUBLIC_FOUND}, f.hidden_details, f.storage_location FROM found_items f "
                       "JOIN item_categories c ON c.id=f.category_id WHERE f.user_id=%s ORDER BY f.id DESC", (user["id"],))
    return {"lost": lost, "found": found, "claims": my_claims(user, conn)}


@app.get("/api/recovery-logs", tags=["history"])
def recovery_logs(found_item_id: int | None = None, _admin=Depends(require_admin), conn=Depends(get_db)):
    sql = ("SELECT r.id, r.found_item_id, f.title AS item_title, r.claim_id, r.action, u.full_name AS performed_by, "
           "r.notes, r.created_at FROM item_recovery_logs r JOIN found_items f ON f.id=r.found_item_id "
           "JOIN users u ON u.id=r.performed_by")
    args = []
    if found_item_id:
        sql += " WHERE r.found_item_id=%s"
        args.append(found_item_id)
    return _all(conn, sql + " ORDER BY r.id DESC LIMIT 200", args)


@app.get("/api/stats", tags=["history"])
def stats(conn=Depends(get_db)):
    q = lambda sql: _one(conn, sql)["n"]  # noqa: E731
    return {
        "lost_open": q("SELECT COUNT(*) n FROM lost_items WHERE status='open'"),
        "lost_recovered": q("SELECT COUNT(*) n FROM lost_items WHERE status='recovered'"),
        "found_available": q("SELECT COUNT(*) n FROM found_items WHERE status IN ('available','claim_pending')"),
        "found_claimed": q("SELECT COUNT(*) n FROM found_items WHERE status IN ('claimed','returned')"),
        "claims_pending": q("SELECT COUNT(*) n FROM item_claims WHERE status='pending'"),
    }


# ---------------------------------------------------------------- transaction demonstration
@app.post("/api/transactions/demo", tags=["transactions"])
def tx_demo(body: DemoIn, admin=Depends(require_admin), conn=Depends(get_db)):
    """Runs the real claim-approval transaction and reads the rows before and after with a separate connection.

    mode=rollback forces step 5 to fail with a real MySQL foreign-key error, so ROLLBACK runs.
    """
    before = transactions.snapshot(body.claim_id)
    if before is None:
        raise HTTPException(404, "Claim not found")
    result = transactions.approve_claim(conn, body.claim_id, admin["id"], f"Transaction demo ({body.mode})",
                                        fail_at="recovery_log" if body.mode == "rollback" else None)
    after = transactions.snapshot(body.claim_id)
    changed = {k: {"before": before[k], "after": after[k]} for k in before if before[k] != after[k]}
    return {
        "database": "MySQL",
        "operation": "Claim approval",
        "mode": body.mode,
        **result,
        "before": before,
        "after": after,
        "changed_fields": changed,
        "verified": (result["status"] == "committed" and bool(changed))
                    or (result["status"] == "rolled_back" and not changed),
        "verification_note": "Before/after values were read with a separate MySQL connection after the transaction ended.",
    }


@app.post("/api/transactions/demo-claim", status_code=201, tags=["transactions"])
def tx_demo_claim(admin=Depends(require_admin), conn=Depends(get_db)):
    """Creates a fresh found item and a pending claim so the demo can be repeated."""
    claimant = _one(conn, "SELECT id FROM users WHERE role='user' ORDER BY id LIMIT 1")
    if not claimant:
        raise HTTPException(409, "Seed data missing: run setup_db.py")
    cat = _one(conn, "SELECT id FROM item_categories ORDER BY id LIMIT 1")
    stamp = secrets.token_hex(2).upper()
    fid = _exec(conn, "INSERT INTO found_items (user_id, category_id, title, description, color, location, date_found, "
                      "hidden_details, status) VALUES (%s,%s,%s,%s,'black','Library front desk',%s,%s,'claim_pending')",
                (admin["id"], cat["id"], f"Demo wallet {stamp}", "Black leather wallet left at the library desk",
                 date.today(), "Library card inside with initials J.R."))
    cid = _exec(conn, "INSERT INTO item_claims (found_item_id, claimant_id, verification_details) VALUES (%s,%s,%s)",
                (fid, claimant["id"], "Black leather, library card with my initials J.R. inside"))
    conn.commit()
    return {"claim_id": cid, "found_item_id": fid}
