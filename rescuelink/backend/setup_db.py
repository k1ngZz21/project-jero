"""Create the RescueLink MongoDB collections ($jsonSchema validators + indexes) and demo data.

Usage (from rescuelink/backend):  python setup_db.py
    --reset-test   drop and rebuild only the `rescuelink_test` database (used by pytest)

Only the `rescuelink` and `rescuelink_test` databases are touched. MongoDB must run as a replica
set (rs0 here) because multi-document transactions need one.
"""
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
from dotenv import dotenv_values
from pymongo import ASCENDING, MongoClient
from pymongo.errors import CollectionInvalid

HERE = Path(__file__).resolve().parent
ENV_FILE = HERE / ".env"

LOCATION = {"bsonType": "object", "required": ["lat", "lng", "address"], "properties": {
    "lat": {"bsonType": "double", "minimum": -90, "maximum": 90},
    "lng": {"bsonType": "double", "minimum": -180, "maximum": 180},
    "address": {"bsonType": "string"}}}

VALIDATORS = {
    "users": {"bsonType": "object", "required": ["username", "full_name", "role", "password_hash"], "properties": {
        "username": {"bsonType": "string", "minLength": 3},
        "role": {"enum": ["reporter", "dispatcher", "admin"]},
        "password_hash": {"bsonType": "string", "minLength": 50}}},
    "incidents": {"bsonType": "object",
                  "required": ["title", "category", "priority", "status", "location", "created_at"], "properties": {
        "title": {"bsonType": "string", "minLength": 3},
        "category": {"enum": ["fire", "medical", "flood", "earthquake", "road_accident", "rescue", "other"]},
        "priority": {"enum": ["low", "medium", "high", "critical"]},
        "status": {"enum": ["reported", "assigned", "in_progress", "resolved", "cancelled"]},
        "location": LOCATION,
        "required_skills": {"bsonType": "array", "items": {"bsonType": "string"}},
        "required_resources": {"bsonType": "array", "items": {"bsonType": "object", "required": ["type", "quantity"],
                                                              "properties": {"quantity": {"bsonType": "int", "minimum": 1}}}}}},
    "responders": {"bsonType": "object", "required": ["name", "unit", "skills", "level", "status", "location"],
                   "properties": {
        "status": {"enum": ["available", "assigned", "off_duty"]},
        "level": {"bsonType": "int", "minimum": 1, "maximum": 3},
        "skills": {"bsonType": "array", "minItems": 1},
        "location": LOCATION}},
    "resources": {"bsonType": "object", "required": ["type", "name", "station", "total", "available"], "properties": {
        "total": {"bsonType": "int", "minimum": 0},
        # The ABORT demonstration relies on this rule: stock can never go negative.
        "available": {"bsonType": "int", "minimum": 0}}},
    "assignments": {"bsonType": "object", "required": ["incident_id", "responder_id", "status", "resources", "created_at"],
                    "properties": {
        "incident_id": {"bsonType": "objectId"},
        "responder_id": {"bsonType": "objectId"},
        "status": {"enum": ["active", "completed", "cancelled"]},
        "resources": {"bsonType": "array"}}},
    "incident_logs": {"bsonType": "object", "required": ["incident_id", "action", "actor", "at"], "properties": {
        "incident_id": {"bsonType": "objectId"}, "action": {"bsonType": "string"}}},
}


def ensure_env() -> dict:
    env = dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}
    if env.get("RESCUELINK_JWT_SECRET"):
        return env
    env = {"RESCUELINK_MONGO_URI": "mongodb://127.0.0.1:27017/?replicaSet=rs0", "RESCUELINK_MONGO_DB": "rescuelink",
           "RESCUELINK_JWT_SECRET": secrets.token_urlsafe(48), "RESCUELINK_FRONTEND_ORIGIN": "http://localhost:3001"}
    ENV_FILE.write_text("".join(f"{k}={v}\n" for k, v in env.items()), encoding="utf-8")
    print(f"Wrote {ENV_FILE.name} with a new JWT secret")
    return env


def build(client: MongoClient, name: str, reset: bool = False) -> None:
    if reset:
        client.drop_database(name)
    db = client[name]
    for coll, schema in VALIDATORS.items():
        try:
            db.create_collection(coll, validator={"$jsonSchema": schema}, validationLevel="strict", validationAction="error")
        except CollectionInvalid:
            db.command("collMod", coll, validator={"$jsonSchema": schema}, validationLevel="strict", validationAction="error")
    db.users.create_index("username", unique=True)
    db.incidents.create_index([("status", ASCENDING), ("priority", ASCENDING)])
    db.responders.create_index("status")
    db.resources.create_index("type")
    db.incident_logs.create_index([("incident_id", ASCENDING), ("at", ASCENDING)])
    # Duplicate assignment prevention, enforced by the database itself:
    db.assignments.create_index([("incident_id", ASCENDING), ("responder_id", ASCENDING)], unique=True,
                                partialFilterExpression={"status": "active"}, name="one_active_per_incident_responder")
    db.assignments.create_index("responder_id", unique=True, partialFilterExpression={"status": "active"},
                                name="one_active_per_responder")
    if db.users.count_documents({}) == 0:
        seed(db)
        print(f"{name}: demo data inserted")
    else:
        print(f"{name}: collections ready, existing data kept")


def seed(db) -> None:
    now = datetime.now(timezone.utc)
    h = lambda pw: bcrypt.hashpw(pw.encode(), bcrypt.gensalt(rounds=12)).decode()  # noqa: E731
    db.users.insert_many([
        {"username": "admin", "full_name": "RescueLink Admin", "role": "admin", "password_hash": h("Admin@123"), "created_at": now},
        {"username": "dispatch", "full_name": "Dana Dispatcher", "role": "dispatcher", "password_hash": h("Dispatch@123"), "created_at": now},
        {"username": "reporter", "full_name": "Rey Reporter", "role": "reporter", "password_hash": h("Report@123"), "created_at": now},
    ])
    loc = lambda lat, lng, addr: {"lat": float(lat), "lng": float(lng), "address": addr}  # noqa: E731
    responders = [
        {"name": "Medic Team Alpha", "unit": "EMS Station 1", "skills": ["paramedic", "first_aid"], "level": 3,
         "location": loc(10.3157, 123.8854, "Cebu City Hall"), "equipment": ["ambulance", "medical_kit", "stretcher"]},
        {"name": "Fire Crew Bravo", "unit": "Fire Station 2", "skills": ["firefighting", "first_aid", "hazmat"], "level": 3,
         "location": loc(10.2980, 123.8990, "Pier Area"), "equipment": ["fire_truck", "medical_kit"]},
        {"name": "Water Rescue Charlie", "unit": "Coast Unit", "skills": ["water_rescue", "first_aid", "search_rescue"], "level": 2,
         "location": loc(10.3300, 123.9300, "Mandaue Riverside"), "equipment": ["rescue_boat", "rope_kit"]},
        {"name": "Search Team Delta", "unit": "USAR Team", "skills": ["search_rescue", "first_aid"], "level": 2,
         "location": loc(10.3450, 123.9000, "Banilad"), "equipment": ["rope_kit", "generator", "medical_kit"]},
        {"name": "Traffic Unit Echo", "unit": "Traffic Command", "skills": ["traffic", "first_aid"], "level": 1,
         "location": loc(10.3100, 123.8800, "Fuente Circle"), "equipment": ["medical_kit"]},
        {"name": "Medic Team Foxtrot", "unit": "EMS Station 3", "skills": ["paramedic", "first_aid"], "level": 2,
         "location": loc(10.2700, 123.8500, "Talisay"), "equipment": ["ambulance", "stretcher"]},
    ]
    for r in responders:
        r.update(status="available", current_assignment=None, contact=None, updated_at=now)
    db.responders.insert_many(responders)
    db.resources.insert_many([
        {"type": "ambulance", "name": "Ambulance", "station": "EMS Station 1", "total": 4, "available": 4, "updated_at": now},
        {"type": "fire_truck", "name": "Fire truck", "station": "Fire Station 2", "total": 3, "available": 3, "updated_at": now},
        {"type": "rescue_boat", "name": "Rescue boat", "station": "Coast Unit", "total": 2, "available": 2, "updated_at": now},
        {"type": "medical_kit", "name": "Medical kit", "station": "Central Depot", "total": 20, "available": 20, "updated_at": now},
        {"type": "stretcher", "name": "Stretcher", "station": "Central Depot", "total": 10, "available": 10, "updated_at": now},
        {"type": "generator", "name": "Generator", "station": "Central Depot", "total": 2, "available": 2, "updated_at": now},
        {"type": "rope_kit", "name": "Rope rescue kit", "station": "USAR Team", "total": 5, "available": 5, "updated_at": now},
    ])
    incidents = [
        ("Kitchen fire in apartment", "Smoke from 3rd floor unit, residents evacuating", "fire", "critical",
         loc(10.3050, 123.8950, "Colon St."), 12, [{"type": "fire_truck", "quantity": 1}, {"type": "medical_kit", "quantity": 2}]),
        ("Motorcycle collision", "Two riders injured, one unconscious", "road_accident", "high",
         loc(10.3180, 123.8900, "Osmeña Blvd."), 2, [{"type": "ambulance", "quantity": 1}, {"type": "stretcher", "quantity": 1}]),
        ("Rising flood water", "Families stranded on rooftops near the river", "flood", "high",
         loc(10.3350, 123.9250, "Mahiga Creek"), 25, [{"type": "rescue_boat", "quantity": 1}]),
        ("Elderly fall at home", "Conscious, possible hip fracture", "medical", "medium",
         loc(10.3220, 123.8820, "Capitol Site"), 1, [{"type": "medical_kit", "quantity": 1}]),
    ]
    for i, (title, desc, cat, prio, location, people, needs) in enumerate(incidents):
        from app.schemas import CATEGORY_SKILLS  # noqa: PLC0415
        created = now - timedelta(minutes=40 - i * 8)
        iid = db.incidents.insert_one({"title": title, "description": desc, "category": cat, "priority": prio,
                                       "location": location, "people_affected": people,
                                       "required_skills": CATEGORY_SKILLS[cat], "required_resources": needs,
                                       "status": "reported", "reported_by": "Rey Reporter",
                                       "created_at": created, "updated_at": created}).inserted_id
        db.incident_logs.insert_one({"incident_id": iid, "action": "reported", "actor": "Rey Reporter", "at": created,
                                     "details": f"{prio} {cat} at {location['address']}"})


if __name__ == "__main__":
    env = ensure_env()
    client = MongoClient(env.get("RESCUELINK_MONGO_URI", "mongodb://127.0.0.1:27017/?replicaSet=rs0"),
                         serverSelectionTimeoutMS=5000)
    hello = client.admin.command("hello")
    if not hello.get("setName"):
        sys.exit("MongoDB is not running as a replica set; transactions need one (see docs/HOW-TO-RUN.md).")
    print(f"Connected to MongoDB {client.server_info()['version']}, replica set {hello['setName']}")
    if "--reset-test" in sys.argv:
        build(client, "rescuelink_test", reset=True)
    else:
        build(client, env.get("RESCUELINK_MONGO_DB", "rescuelink"))
