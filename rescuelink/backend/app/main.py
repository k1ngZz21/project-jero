"""RescueLink API: Emergency Response Coordination. Runs on port 8002 and uses MongoDB only."""
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo import DESCENDING
from pymongo.errors import DuplicateKeyError, PyMongoError, ServerSelectionTimeoutError, WriteError

from . import config, recommend, transactions
from .db import client, get_db
from .schemas import (AssignIn, AssignmentUpdate, DemoIn, IncidentIn, IncidentUpdate, LoginIn, RegisterIn,
                      ResourceIn, ResourceUpdate, ResponderIn, ResponderUpdate)
from .security import create_token, current_user, hash_password, require_admin, require_dispatcher, verify_password

app = FastAPI(
    title="RescueLink API",
    version="1.0.0",
    description="Emergency Response Coordination. Database: MongoDB replica set rs0. Port 8002.",
)
app.add_middleware(CORSMiddleware, allow_origins=[config.FRONTEND_ORIGIN], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ServerSelectionTimeoutError)
async def db_down(_: Request, __: Exception):
    return JSONResponse(status_code=503, content={"detail": "Database unavailable"})


@app.exception_handler(DuplicateKeyError)
async def dup(_: Request, exc: DuplicateKeyError):
    return JSONResponse(status_code=409, content={"detail": "Duplicate value", "key": exc.details.get("keyValue")})


@app.exception_handler(WriteError)
async def write_error(_: Request, exc: WriteError):
    return JSONResponse(status_code=422, content={"detail": f"MongoDB rejected the write: {exc.details.get('errmsg')}"})


# ---------------------------------------------------------------- helpers
def out(value):
    """Make BSON JSON-safe: ObjectId -> str, datetime -> ISO string."""
    if isinstance(value, list):
        return [out(v) for v in value]
    if isinstance(value, dict):
        return {("id" if k == "_id" else k): out(v) for k, v in value.items() if k != "password_hash"}
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def oid(value: str) -> ObjectId:
    try:
        return ObjectId(value)
    except (InvalidId, TypeError):
        raise HTTPException(404, "Not found")


def now() -> datetime:
    return datetime.now(timezone.utc)


def _get(coll, _id: str, what: str) -> dict:
    doc = coll.find_one({"_id": oid(_id)})
    if not doc:
        raise HTTPException(404, f"{what} not found")
    return doc


PRIORITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


# ---------------------------------------------------------------- system / auth
@app.get("/api/health", tags=["system"])
def health(db=Depends(get_db)):
    base = {"service": "rescuelink-api", "api_port": 8002, "database": "MongoDB", "db": db.name}
    try:
        hello = client().admin.command("hello")
        return {**base, "status": "ok", "version": client().server_info()["version"],
                "replica_set": hello.get("setName"), "collections": len(db.list_collection_names())}
    except PyMongoError as exc:
        return JSONResponse(status_code=503, content={**base, "status": "unavailable", "error": str(exc)[:200]})


DB_COLLECTIONS = ["users", "incidents", "responders", "resources", "assignments", "incident_logs"]


@app.get("/api/database", tags=["system"])
def database_view(limit: int = Query(10, ge=1, le=50), _user=Depends(require_dispatcher), db=Depends(get_db)):
    """Read-only view of the live MongoDB collections (dispatcher/admin). Password hashes are never returned."""
    info = {c["name"]: c for c in db.list_collections()}
    collections = []
    for name in DB_COLLECTIONS:
        coll = db[name]
        validator = info.get(name, {}).get("options", {}).get("validator", {})
        collections.append({
            "name": name,
            "rows_total": coll.count_documents({}),
            "validator_required": validator.get("$jsonSchema", {}).get("required", []),
            "indexes": [ix["name"] for ix in coll.list_indexes()],
            "rows": out(list(coll.find({}, {"password_hash": 0}).sort("_id", DESCENDING).limit(limit))),
            "hidden_columns": ["password_hash"] if name == "users" else [],
        })
    hello = client().admin.command("hello")
    return {"database": "MongoDB", "version": client().server_info()["version"], "schema": db.name,
            "replica_set": hello.get("setName"), "primary": hello.get("primary"), "tables": collections}


@app.post("/api/auth/register", status_code=201, tags=["auth"])
def register(body: RegisterIn, db=Depends(get_db)):
    doc = {"username": body.username.lower(), "full_name": body.full_name, "role": "reporter",
           "password_hash": hash_password(body.password), "created_at": now()}
    uid = db.users.insert_one(doc).inserted_id  # unique index on username -> 409 via DuplicateKeyError
    return {"token": create_token(str(uid), "reporter", body.full_name), "user": out({**doc, "_id": uid})}


@app.post("/api/auth/login", tags=["auth"])
def login(body: LoginIn, db=Depends(get_db)):
    user = db.users.find_one({"username": body.username.lower()})
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(401, "Wrong username or password")
    return {"token": create_token(str(user["_id"]), user["role"], user["full_name"]), "user": out(user)}


@app.get("/api/auth/me", tags=["auth"])
def me(user=Depends(current_user), db=Depends(get_db)):
    return out(_get(db.users, user["id"], "User"))


# ---------------------------------------------------------------- incidents
@app.get("/api/incidents", tags=["incidents"])
def list_incidents(status: str | None = Query(None, pattern="^(reported|assigned|in_progress|resolved|cancelled|open)$"),
                   priority: str | None = Query(None, pattern="^(low|medium|high|critical)$"),
                   category: str | None = Query(None, max_length=30), db=Depends(get_db)):
    q: dict = {}
    if status == "open":
        q["status"] = {"$in": ["reported", "assigned", "in_progress"]}
    elif status:
        q["status"] = status
    if priority:
        q["priority"] = priority
    if category:
        q["category"] = category
    docs = list(db.incidents.find(q).sort("created_at", DESCENDING).limit(300))
    docs.sort(key=lambda d: (d["status"] in ("resolved", "cancelled"), PRIORITY_ORDER[d["priority"]]))
    return out(docs)


@app.get("/api/incidents/{incident_id}", tags=["incidents"])
def get_incident(incident_id: str, db=Depends(get_db)):
    doc = _get(db.incidents, incident_id, "Incident")
    assignments = list(db.assignments.aggregate([
        {"$match": {"incident_id": doc["_id"]}},
        {"$lookup": {"from": "responders", "localField": "responder_id", "foreignField": "_id", "as": "responder"}},
        {"$unwind": "$responder"},
        {"$project": {"status": 1, "resources": 1, "created_at": 1, "closed_at": 1, "assigned_by": 1,
                      "responder._id": 1, "responder.name": 1, "responder.unit": 1}},
        {"$sort": {"created_at": -1}},
    ]))
    logs = list(db.incident_logs.find({"incident_id": doc["_id"]}).sort("at", DESCENDING))
    return out({**doc, "assignments": assignments, "logs": logs})


@app.post("/api/incidents", status_code=201, tags=["incidents"])
def create_incident(body: IncidentIn, user=Depends(current_user), db=Depends(get_db)):
    doc = body.model_dump()
    doc["required_skills"] = doc["required_skills"] or recommend.CATEGORY_SKILLS[body.category]
    doc.update(status="reported", reported_by=user["name"], created_at=now(), updated_at=now())
    iid = db.incidents.insert_one(doc).inserted_id
    db.incident_logs.insert_one({"incident_id": iid, "action": "reported", "actor": user["name"], "at": now(),
                                 "details": f"{body.priority} {body.category} at {body.location.address}"})
    return out({**doc, "_id": iid})


@app.patch("/api/incidents/{incident_id}", tags=["incidents"])
def update_incident(incident_id: str, body: IncidentUpdate, user=Depends(require_dispatcher), db=Depends(get_db)):
    doc = _get(db.incidents, incident_id, "Incident")
    fields = body.model_dump(exclude_none=True)
    if not fields:
        raise HTTPException(422, "Nothing to update")
    if fields.get("status") in ("resolved", "cancelled") and db.assignments.count_documents(
            {"incident_id": doc["_id"], "status": "active"}):
        raise HTTPException(409, "Complete or cancel the active assignments first")
    db.incidents.update_one({"_id": doc["_id"]}, {"$set": {**fields, "updated_at": now()}})
    db.incident_logs.insert_one({"incident_id": doc["_id"], "action": "updated", "actor": user["name"], "at": now(),
                                 "details": ", ".join(f"{k}={v}" for k, v in fields.items())})
    return get_incident(incident_id, db)


@app.delete("/api/incidents/{incident_id}", status_code=204, tags=["incidents"])
def delete_incident(incident_id: str, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = _get(db.incidents, incident_id, "Incident")
    if db.assignments.count_documents({"incident_id": doc["_id"]}):
        raise HTTPException(409, "Incident has assignments; cancel it instead of deleting")
    db.incident_logs.delete_many({"incident_id": doc["_id"]})
    db.incidents.delete_one({"_id": doc["_id"]})


@app.get("/api/incidents/{incident_id}/recommendations", tags=["allocation"])
def recommendations(incident_id: str, _user=Depends(require_dispatcher), db=Depends(get_db)):
    incident = _get(db.incidents, incident_id, "Incident")
    result = recommend.recommend(incident, list(db.responders.find()))
    stock = {d["type"]: d for d in db.resources.find()}
    result["resource_check"] = [
        {"type": need["type"], "quantity": need["quantity"],
         "available": stock[need["type"]]["available"] if need["type"] in stock else 0,
         "resource_id": str(stock[need["type"]]["_id"]) if need["type"] in stock else None}
        for need in incident.get("required_resources", [])
    ]
    return out(result)


# ---------------------------------------------------------------- responders
@app.get("/api/responders", tags=["responders"])
def list_responders(status: str | None = Query(None, pattern="^(available|assigned|off_duty)$"), db=Depends(get_db)):
    return out(list(db.responders.find({"status": status} if status else {}).sort("name")))


@app.post("/api/responders", status_code=201, tags=["responders"])
def create_responder(body: ResponderIn, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = {**body.model_dump(), "status": "available", "current_assignment": None, "updated_at": now()}
    doc["_id"] = db.responders.insert_one(doc).inserted_id
    return out(doc)


@app.patch("/api/responders/{responder_id}", tags=["responders"])
def update_responder(responder_id: str, body: ResponderUpdate, _user=Depends(require_dispatcher), db=Depends(get_db)):
    doc = _get(db.responders, responder_id, "Responder")
    fields = body.model_dump(exclude_none=True)
    if not fields:
        raise HTTPException(422, "Nothing to update")
    if "status" in fields and doc["status"] == "assigned":
        raise HTTPException(409, "Responder is on an active assignment; complete it first")
    db.responders.update_one({"_id": doc["_id"]}, {"$set": {**fields, "updated_at": now()}})
    return out(db.responders.find_one({"_id": doc["_id"]}))


@app.delete("/api/responders/{responder_id}", status_code=204, tags=["responders"])
def delete_responder(responder_id: str, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = _get(db.responders, responder_id, "Responder")
    if db.assignments.count_documents({"responder_id": doc["_id"]}):
        raise HTTPException(409, "Responder has assignment history; set them off duty instead")
    db.responders.delete_one({"_id": doc["_id"]})


# ---------------------------------------------------------------- resources
@app.get("/api/resources", tags=["resources"])
def list_resources(db=Depends(get_db)):
    return out(list(db.resources.find().sort("name")))


@app.post("/api/resources", status_code=201, tags=["resources"])
def create_resource(body: ResourceIn, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = {**body.model_dump(), "available": body.total, "updated_at": now()}
    doc["_id"] = db.resources.insert_one(doc).inserted_id
    return out(doc)


@app.patch("/api/resources/{resource_id}", tags=["resources"])
def update_resource(resource_id: str, body: ResourceUpdate, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = _get(db.resources, resource_id, "Resource")
    fields = body.model_dump(exclude_none=True)
    if not fields:
        raise HTTPException(422, "Nothing to update")
    update: dict = {"$set": {**fields, "updated_at": now()}}
    if "total" in fields:
        in_use = doc["total"] - doc["available"]
        if fields["total"] < in_use:
            raise HTTPException(409, f"{in_use} unit(s) are reserved; total cannot go below that")
        update["$set"]["available"] = fields["total"] - in_use
    db.resources.update_one({"_id": doc["_id"]}, update)
    return out(db.resources.find_one({"_id": doc["_id"]}))


@app.delete("/api/resources/{resource_id}", status_code=204, tags=["resources"])
def delete_resource(resource_id: str, _admin=Depends(require_admin), db=Depends(get_db)):
    doc = _get(db.resources, resource_id, "Resource")
    if doc["available"] != doc["total"]:
        raise HTTPException(409, "Some units are reserved; it cannot be deleted")
    db.resources.delete_one({"_id": doc["_id"]})


# ---------------------------------------------------------------- assignments (transaction)
@app.get("/api/assignments", tags=["assignments"])
def list_assignments(status: str | None = Query(None, pattern="^(active|completed|cancelled)$"), db=Depends(get_db)):
    pipeline = [
        {"$match": {"status": status} if status else {}},
        {"$lookup": {"from": "responders", "localField": "responder_id", "foreignField": "_id", "as": "responder"}},
        {"$lookup": {"from": "incidents", "localField": "incident_id", "foreignField": "_id", "as": "incident"}},
        {"$unwind": "$responder"}, {"$unwind": "$incident"},
        {"$project": {"status": 1, "resources": 1, "created_at": 1, "closed_at": 1, "assigned_by": 1, "note": 1,
                      "responder._id": 1, "responder.name": 1, "responder.unit": 1,
                      "incident._id": 1, "incident.title": 1, "incident.priority": 1}},
        {"$sort": {"created_at": -1}}, {"$limit": 300},
    ]
    return out(list(db.assignments.aggregate(pipeline)))


@app.post("/api/assignments", status_code=201, tags=["assignments"])
def create_assignment(body: AssignIn, user=Depends(require_dispatcher), db=Depends(get_db)):
    result = transactions.assign_responder(db, body.incident_id, body.responder_id,
                                           [r.model_dump() for r in body.resources], user, body.note)
    if result["status"] != "committed":
        raise HTTPException(409, detail=result)
    return result


@app.patch("/api/assignments/{assignment_id}", tags=["assignments"])
def update_assignment(assignment_id: str, body: AssignmentUpdate, user=Depends(require_dispatcher), db=Depends(get_db)):
    oid(assignment_id)
    result = transactions.close_assignment(db, assignment_id, body.status, user)
    if result["status"] != "committed":
        raise HTTPException(409, detail=result)
    return result


# ---------------------------------------------------------------- stats
@app.get("/api/stats", tags=["system"])
def stats(db=Depends(get_db)):
    open_q = {"status": {"$in": ["reported", "assigned", "in_progress"]}}
    by_priority = {d["_id"]: d["n"] for d in db.incidents.aggregate(
        [{"$match": open_q}, {"$group": {"_id": "$priority", "n": {"$sum": 1}}}])}
    return {
        "open_incidents": db.incidents.count_documents(open_q),
        "open_by_priority": by_priority,
        "responders_available": db.responders.count_documents({"status": "available"}),
        "responders_assigned": db.responders.count_documents({"status": "assigned"}),
        "active_assignments": db.assignments.count_documents({"status": "active"}),
        "resolved_incidents": db.incidents.count_documents({"status": "resolved"}),
    }


# ---------------------------------------------------------------- transaction demonstration
@app.post("/api/transactions/demo", tags=["transactions"])
def tx_demo(body: DemoIn, user=Depends(require_dispatcher), db=Depends(get_db)):
    """Runs the real assignment transaction. mode=abort forces a validator rejection at the reservation step."""
    incident = (db.incidents.find_one({"_id": oid(body.incident_id)}) if body.incident_id else
                db.incidents.find_one({"status": {"$in": ["reported", "assigned"]}}, sort=[("created_at", DESCENDING)]))
    responder = (db.responders.find_one({"_id": oid(body.responder_id)}) if body.responder_id else
                 db.responders.find_one({"status": "available"}, sort=[("name", 1)]))
    if not incident or not responder:
        raise HTTPException(409, "Need an open incident and an available responder for the demo")
    kit = db.resources.find_one({"type": "medical_kit", "available": {"$gte": 1}})
    reservations = [{"resource_id": str(kit["_id"]), "quantity": 1}] if kit else []
    iid, rid = str(incident["_id"]), str(responder["_id"])

    before = transactions.snapshot(iid, rid)
    result = transactions.assign_responder(db, iid, rid, reservations, user, f"Transaction demo ({body.mode})",
                                           fail_at="reserve" if body.mode == "abort" else None)
    after = transactions.snapshot(iid, rid)
    changed = {}
    for k in before:
        if k == "resources_available":
            for name, val in before[k].items():
                if after[k].get(name) != val:
                    changed[f"resources_available.{name}"] = {"before": val, "after": after[k].get(name)}
        elif before[k] != after[k]:
            changed[k] = {"before": before[k], "after": after[k]}
    return {
        "database": "MongoDB (replica set rs0)",
        "operation": "Emergency responder assignment",
        "mode": body.mode,
        "incident": {"id": iid, "title": incident["title"]},
        "responder": {"id": rid, "name": responder["name"]},
        "reserved": [{"resource": kit["name"], "quantity": 1}] if kit else [],
        **result,
        "before": before,
        "after": after,
        "changed_fields": changed,
        "verified": (result["status"] == "committed" and bool(changed))
                    or (result["status"] == "aborted" and not changed),
        "verification_note": "Before/after values were read with a new MongoClient outside the transaction session.",
    }


@app.exception_handler(PyMongoError)
async def mongo_error(_: Request, exc: PyMongoError):
    return JSONResponse(status_code=500, content={"detail": f"Database error: {exc}"})
