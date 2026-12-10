"""Settings for the RescueLink API. Values come from rescuelink/backend/.env."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _require(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing setting {name}. Run setup_db.py to create .env.")
    return value


# Transactions need a replica set; rs0 is the local single-node replica set.
MONGO_URI = os.getenv("RESCUELINK_MONGO_URI", "mongodb://127.0.0.1:27017/?replicaSet=rs0")
MONGO_DB = os.getenv("RESCUELINK_MONGO_DB", "rescuelink")
JWT_SECRET = _require("RESCUELINK_JWT_SECRET")
JWT_HOURS = int(os.getenv("RESCUELINK_JWT_HOURS", "8"))
FRONTEND_ORIGIN = os.getenv("RESCUELINK_FRONTEND_ORIGIN", "http://localhost:3001")
