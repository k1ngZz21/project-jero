"""Settings for the QueueWise API. Values come from queuewise/backend/.env."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DB_PATH = Path(os.getenv("QUEUEWISE_DB_PATH", "data/queuewise.db"))
if not DB_PATH.is_absolute():
    DB_PATH = BASE_DIR / DB_PATH
JWT_SECRET = os.getenv("QUEUEWISE_JWT_SECRET") or ""
if not JWT_SECRET:
    raise RuntimeError("Missing QUEUEWISE_JWT_SECRET. Run setup_db.py to create .env.")
JWT_HOURS = int(os.getenv("QUEUEWISE_JWT_HOURS", "10"))
FRONTEND_ORIGIN = os.getenv("QUEUEWISE_FRONTEND_ORIGIN", "http://localhost:3002")
