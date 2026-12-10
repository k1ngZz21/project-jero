"""MongoDB connection management: one MongoClient (it pools connections) for the whole process."""
from functools import lru_cache

from pymongo import MongoClient
from pymongo.database import Database

from . import config


@lru_cache(maxsize=1)
def client() -> MongoClient:
    return MongoClient(config.MONGO_URI, serverSelectionTimeoutMS=4000, tz_aware=True)


def get_db() -> Database:
    return client()[config.MONGO_DB]
