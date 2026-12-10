"""Responder assignment as one MongoDB multi-document transaction (replica set rs0).

Steps (match docs/DIAGRAMS.md, "RescueLink transaction flowchart"):
  1. Start a client session
  2. Start a transaction (read concern 'snapshot', write concern 'majority')
  3. Check the responder is 'available' and not already on this incident
  4. Check every requested resource has enough units available
  5. Insert the assignment document
  6. Update the responder status to 'assigned' (conditional on still being 'available')
  7. Reserve the resources ($inc available by -quantity, conditional on available >= quantity)
  8. Mark the incident 'assigned' and write an incident_logs entry
  9. COMMIT, or ABORT if any step fails

fail_at="reserve" makes step 7 push a resource's 'available' below zero. The collection's
$jsonSchema validator (minimum 0) rejects that write, MongoDB raises error 121, and the
transaction is aborted, so the assignment and responder change from steps 5 and 6 vanish.
"""
import time
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import MongoClient, ReadPreference
from pymongo.errors import PyMongoError
from pymongo.read_concern import ReadConcern
from pymongo.write_concern import WriteConcern

from . import config
from .db import client


class TxFailed(Exception):
    pass


class TxLog:
    def __init__(self) -> None:
        self.steps: list[dict] = []
        self._t0 = time.perf_counter()

    def add(self, step: str, detail: str, ok: bool = True) -> None:
        self.steps.append({"n": len(self.steps) + 1, "step": step, "detail": detail, "ok": ok,
                           "ms": round((time.perf_counter() - self._t0) * 1000, 1)})


def now() -> datetime:
    return datetime.now(timezone.utc)


def assign_responder(db, incident_id: str, responder_id: str, reservations: list[dict],
                     actor: dict, note: str | None = None, fail_at: str | None = None) -> dict:
    log = TxLog()
    inc_oid, resp_oid = ObjectId(incident_id), ObjectId(responder_id)
    with client().start_session() as session:
        log.add("Start session", f"logical session {session.session_id['id'].hex()[:12]}...")
        try:
            session.start_transaction(read_concern=ReadConcern("snapshot"), write_concern=WriteConcern("majority"),
                                      read_preference=ReadPreference.PRIMARY)
            log.add("Start transaction", "readConcern snapshot, writeConcern majority")

            incident = db.incidents.find_one({"_id": inc_oid}, session=session)
            if not incident:
                raise TxFailed("Incident not found")
            if incident["status"] in ("resolved", "cancelled"):
                raise TxFailed(f"Incident is {incident['status']}")
            responder = db.responders.find_one({"_id": resp_oid}, session=session)
            if not responder:
                raise TxFailed("Responder not found")
            if responder["status"] != "available":
                raise TxFailed(f"Responder {responder['name']} is not available (status: {responder['status']})")
            if db.assignments.find_one({"incident_id": inc_oid, "responder_id": resp_oid, "status": "active"},
                                       session=session):
                raise TxFailed("Duplicate assignment: this responder is already assigned to this incident")
            log.add("Check responder availability", f"{responder['name']} is available")

            wanted = []
            for res in reservations:
                doc = db.resources.find_one({"_id": ObjectId(res["resource_id"])}, session=session)
                if not doc:
                    raise TxFailed(f"Resource {res['resource_id']} not found")
                if doc["available"] < res["quantity"]:
                    raise TxFailed(f"Not enough {doc['name']}: {doc['available']} available, {res['quantity']} requested")
                wanted.append((doc, res["quantity"]))
            log.add("Check resource availability",
                    ", ".join(f"{d['name']} {d['available']}>={q}" for d, q in wanted) or "no resources requested")

            assignment = {
                "incident_id": inc_oid, "responder_id": resp_oid,
                "resources": [{"resource_id": d["_id"], "name": d["name"], "quantity": q} for d, q in wanted],
                "status": "active", "note": note, "assigned_by": actor["name"], "created_at": now(),
            }
            aid = db.assignments.insert_one(assignment, session=session).inserted_id
            log.add("Create assignment", f"assignments._id {aid}")

            r = db.responders.update_one({"_id": resp_oid, "status": "available"},
                                         {"$set": {"status": "assigned", "current_assignment": aid, "updated_at": now()}},
                                         session=session)
            if r.modified_count != 1:
                raise TxFailed("Responder was taken by another dispatcher")
            log.add("Update responder status", f"{responder['name']}: available -> assigned")

            for doc, qty in wanted:
                if fail_at == "reserve":
                    # Deliberately invalid: drives 'available' below 0, which the $jsonSchema validator rejects.
                    db.resources.update_one({"_id": doc["_id"]}, {"$inc": {"available": -(doc["available"] + qty + 1)}},
                                            session=session)
                r = db.resources.update_one({"_id": doc["_id"], "available": {"$gte": qty}},
                                            {"$inc": {"available": -qty}}, session=session)
                if r.modified_count != 1:
                    raise TxFailed(f"{doc['name']} ran out while reserving")
            if fail_at == "reserve" and not wanted:
                raise TxFailed("Forced failure at resource reservation")
            log.add("Reserve resources", ", ".join(f"{d['name']} -{q}" for d, q in wanted) or "none")

            db.incidents.update_one({"_id": inc_oid, "status": {"$in": ["reported", "assigned"]}},
                                    {"$set": {"status": "assigned", "updated_at": now()}}, session=session)
            db.incident_logs.insert_one({"incident_id": inc_oid, "action": "responder_assigned",
                                         "actor": actor["name"], "at": now(),
                                         "details": f"{responder['name']} ({responder['unit']}) assigned"},
                                        session=session)
            log.add("Update incident + write log", "incident -> assigned, incident_logs entry added")

            session.commit_transaction()
            log.add("COMMIT", "All writes are now visible to other sessions")
            return {"status": "committed", "assignment_id": str(aid), "log": log.steps}
        except (TxFailed, PyMongoError) as exc:
            code = getattr(exc, "code", None)
            message = str(exc) if not code else f"MongoDB error {code}: {getattr(exc, 'details', {}).get('errmsg', str(exc))}"
            log.add("Error", message, ok=False)
            if session.in_transaction:
                session.abort_transaction()
            log.add("ABORT", "Transaction aborted; none of its writes were saved", ok=False)
            return {"status": "aborted", "error": message, "log": log.steps}


def close_assignment(db, assignment_id: str, new_status: str, actor: dict) -> dict:
    """Complete or cancel an assignment: free the responder and return the resources, in one transaction."""
    log = TxLog()
    with client().start_session() as session:
        try:
            session.start_transaction(read_concern=ReadConcern("snapshot"), write_concern=WriteConcern("majority"))
            log.add("Start transaction", "")
            a = db.assignments.find_one({"_id": ObjectId(assignment_id)}, session=session)
            if not a:
                raise TxFailed("Assignment not found")
            if a["status"] != "active":
                raise TxFailed(f"Assignment is already {a['status']}")
            db.assignments.update_one({"_id": a["_id"]}, {"$set": {"status": new_status, "closed_at": now()}},
                                      session=session)
            db.responders.update_one({"_id": a["responder_id"]},
                                     {"$set": {"status": "available", "current_assignment": None, "updated_at": now()}},
                                     session=session)
            for res in a["resources"]:
                db.resources.update_one({"_id": res["resource_id"]}, {"$inc": {"available": res["quantity"]}},
                                        session=session)
            log.add("Release responder and resources", f"{len(a['resources'])} resource line(s) returned")
            db.incident_logs.insert_one({"incident_id": a["incident_id"], "action": f"assignment_{new_status}",
                                         "actor": actor["name"], "at": now(), "details": f"assignment {assignment_id}"},
                                        session=session)
            session.commit_transaction()
            log.add("COMMIT", "")
            return {"status": "committed", "log": log.steps}
        except (TxFailed, PyMongoError) as exc:
            log.add("Error", str(exc), ok=False)
            if session.in_transaction:
                session.abort_transaction()
            log.add("ABORT", "", ok=False)
            return {"status": "aborted", "error": str(exc), "log": log.steps}


def snapshot(incident_id: str, responder_id: str) -> dict:
    """Read the stored state with a brand-new MongoClient, outside any session."""
    fresh = MongoClient(config.MONGO_URI, serverSelectionTimeoutMS=4000)
    try:
        db = fresh[config.MONGO_DB]
        inc_oid, resp_oid = ObjectId(incident_id), ObjectId(responder_id)
        incident = db.incidents.find_one({"_id": inc_oid}, {"status": 1, "title": 1})
        responder = db.responders.find_one({"_id": resp_oid}, {"status": 1, "name": 1})
        return {
            "incident_status": incident["status"] if incident else None,
            "responder_status": responder["status"] if responder else None,
            "active_assignments_for_incident": db.assignments.count_documents({"incident_id": inc_oid, "status": "active"}),
            "incident_log_entries": db.incident_logs.count_documents({"incident_id": inc_oid}),
            "resources_available": {d["name"]: d["available"] for d in db.resources.find({}, {"name": 1, "available": 1}).sort("name")},
        }
    finally:
        fresh.close()
