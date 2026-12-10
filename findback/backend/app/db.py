"""MySQL connection management. One connection per request, closed when the request ends."""
from collections.abc import Iterator

import pymysql
from pymysql.cursors import DictCursor

from . import config


def connect() -> pymysql.connections.Connection:
    return pymysql.connect(
        host=config.MYSQL_HOST,
        port=config.MYSQL_PORT,
        user=config.MYSQL_USER,
        password=config.MYSQL_PASSWORD,
        database=config.MYSQL_DATABASE,
        cursorclass=DictCursor,
        autocommit=False,
        charset="utf8mb4",
        connect_timeout=5,
    )


def get_db() -> Iterator[pymysql.connections.Connection]:
    """FastAPI dependency. Rolls back anything left open, so a failed request never leaves a half-done change."""
    conn = connect()
    try:
        yield conn
    finally:
        try:
            conn.rollback()
        finally:
            conn.close()
