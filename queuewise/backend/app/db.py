"""SQLite connection management. One connection per request; transactions are started explicitly."""
import sqlite3
from collections.abc import Iterator

from . import config


def connect() -> sqlite3.Connection:
    # isolation_level=None: Python does not open transactions by itself; the code issues BEGIN/COMMIT/ROLLBACK.
    conn = sqlite3.connect(config.DB_PATH, isolation_level=None, timeout=5, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def get_db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
    finally:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        conn.close()


def rows(cur) -> list[dict]:
    return [dict(r) for r in cur.fetchall()]


def one(cur) -> dict | None:
    r = cur.fetchone()
    return dict(r) if r else None
