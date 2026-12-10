"""Create the QueueWise SQLite database file, its tables and demo data.

Usage (from queuewise/backend):  python setup_db.py
    --db PATH     build a different file (pytest uses data/queuewise_test.db)
    --reset       delete that file first (only allowed for files whose name contains 'test')

Re-running without --reset keeps existing data.
"""
import secrets
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

import bcrypt
from dotenv import dotenv_values

HERE = Path(__file__).resolve().parent
ENV_FILE = HERE / ".env"
SCHEMA = (HERE / "sql" / "schema.sql").read_text(encoding="utf-8")


def ensure_env() -> dict:
    env = dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}
    if env.get("QUEUEWISE_JWT_SECRET"):
        return env
    env = {"QUEUEWISE_DB_PATH": "data/queuewise.db",
           "QUEUEWISE_JWT_SECRET": secrets.token_urlsafe(48),
           "QUEUEWISE_FRONTEND_ORIGIN": "http://localhost:3002"}
    ENV_FILE.write_text("".join(f"{k}={v}\n" for k, v in env.items()), encoding="utf-8")
    print(f"Wrote {ENV_FILE.name} with a new JWT secret")
    return env


def build(path: Path, reset: bool = False) -> None:
    if reset:
        if "test" not in path.name:
            sys.exit("--reset is only allowed on a test database file")
        for suffix in ("", "-wal", "-shm"):
            Path(str(path) + suffix).unlink(missing_ok=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    if conn.execute("SELECT COUNT(*) FROM staff_users").fetchone()[0] == 0:
        seed(conn)
        print(f"{path.name}: demo data inserted")
    else:
        print(f"{path.name}: tables ready, existing data kept")
    conn.commit()
    conn.close()


def seed(conn: sqlite3.Connection) -> None:
    h = lambda pw: bcrypt.hashpw(pw.encode(), bcrypt.gensalt(rounds=12)).decode()  # noqa: E731
    conn.executemany("INSERT INTO staff_users (username, full_name, role, password_hash) VALUES (?,?,?,?)", [
        ("admin", "QueueWise Admin", "admin", h("Admin@123")),
        ("staff", "Sam Staff", "staff", h("Staff@123")),
    ])
    conn.executemany("INSERT INTO service_categories (code, name, avg_service_minutes, priority_enabled, priority_ratio, "
                     "max_wait_minutes) VALUES (?,?,?,?,?,?)", [
        ("A", "General Inquiries", 5, 1, 2, 30),
        ("B", "Payments", 3, 1, 2, 20),
        ("C", "Document Requests", 8, 1, 1, 45),
    ])
    conn.executemany("INSERT INTO service_counters (name, category_id, staff_name) VALUES (?,?,?)", [
        ("Counter 1", 1, "Sam Staff"), ("Counter 2", 2, "Lea Cruz"), ("Counter 3", None, "Ben Tan"),
    ])
    # A starting queue for today. One standard ticket is 35 minutes old to show the anti-starvation rule.
    now = datetime.now()
    today = now.strftime("%Y-%m-%d")
    tickets = [  # (name, priority_type, category, minutes ago)
        ("Pedro Garcia", "none", 1, 35), ("Lola Reyes", "senior", 1, 12), ("Mark Lim", "none", 1, 10),
        ("Grace Uy", "pregnant", 1, 6), ("Carlo Sy", "none", 1, 4),
        ("Nina Ramos", "none", 2, 9), ("Jose Bautista", "pwd", 2, 3),
        ("Ella Torres", "none", 3, 15),
    ]
    numbers: dict[int, int] = {}
    for name, ptype, cat, ago in tickets:
        cid = conn.execute("INSERT INTO customers (name, priority_type) VALUES (?,?)", (name, ptype)).lastrowid
        numbers[cat] = numbers.get(cat, 0) + 1
        code = "ABC"[cat - 1]
        issued = (now - timedelta(minutes=ago)).strftime("%Y-%m-%d %H:%M:%S")
        qtype = "priority" if ptype != "none" else "standard"
        tid = conn.execute("INSERT INTO queue_tickets (ticket_number, service_date, customer_id, category_id, queue_type, "
                           "issued_at) VALUES (?,?,?,?,?,?)",
                           (f"{code}-{numbers[cat]:03d}", today, cid, cat, qtype, issued)).lastrowid
        conn.execute("INSERT INTO queue_history (ticket_id, action, note, created_at) VALUES (?,?,?,?)",
                     (tid, "issued", f"{qtype} queue ({ptype})", issued))
    for cat, n in numbers.items():
        conn.execute("INSERT INTO service_statistics (service_date, category_id, tickets_issued) VALUES (?,?,?)",
                     (today, cat, n))


if __name__ == "__main__":
    env = ensure_env()
    args = sys.argv[1:]
    target = Path(args[args.index("--db") + 1]) if "--db" in args else Path(env["QUEUEWISE_DB_PATH"])
    if not target.is_absolute():
        target = HERE / target
    build(target, reset="--reset" in args)
