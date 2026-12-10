"""Settings for the FindBack API. Values come from findback/backend/.env, never from code."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _require(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing setting {name}. Copy .env.example to .env and run setup_db.py.")
    return value


MYSQL_HOST = os.getenv("FINDBACK_MYSQL_HOST", "127.0.0.1")
MYSQL_PORT = int(os.getenv("FINDBACK_MYSQL_PORT", "3306"))
MYSQL_USER = _require("FINDBACK_MYSQL_USER")
MYSQL_PASSWORD = _require("FINDBACK_MYSQL_PASSWORD")
# Tests set FINDBACK_MYSQL_DATABASE to findback_test before importing the app.
MYSQL_DATABASE = os.getenv("FINDBACK_MYSQL_DATABASE", "findback")

JWT_SECRET = _require("FINDBACK_JWT_SECRET")
JWT_HOURS = int(os.getenv("FINDBACK_JWT_HOURS", "8"))

FRONTEND_ORIGIN = os.getenv("FINDBACK_FRONTEND_ORIGIN", "http://localhost:3000")
UPLOAD_DIR = Path(os.getenv("FINDBACK_UPLOAD_DIR") or BASE_DIR / "uploads")
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
