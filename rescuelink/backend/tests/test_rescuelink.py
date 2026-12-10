"""RescueLink API tests against the real MongoDB test database `rescuelink_test` (replica set rs0).

Run from rescuelink/backend:  ..\\..\\.venv\\Scripts\\python -m pytest -v
"""
import os
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
os.environ["RESCUELINK_MONGO_DB"] = "rescuelink_test"  # before importing the app
subprocess.run([sys.executable, "setup_db.py", "--reset-test"], cwd=HERE, check=True)

from bson import ObjectId  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import get_db  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)
db = get_db()


def login(username: str, password: str) -> dict:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def dispatcher():
    return login("dispatch", "Dispatch@123")


@pytest.fixture(scope="module")
def reporter():
    return login("reporter", "Report@123")


@pytest.fixture(scope="module")
def admin():
    return login("admin", "Admin@123")


def responder_id(name: str) -> str:
    return str(db.responders.find_one({"name": name})["_id"])


def resource(type_: str) -> dict:
    return db.resources.find_one({"type": type_})


def incident_id(title: str) -> str:
    return str(db.incidents.find_one({"title": title})["_id"])


def test_uses_test_database_and_replica_set():
    h = client.get("/api/health").json()
    assert h["db"] == "rescuelink_test" and h["replica_set"] == "rs0"


def test_password_is_hashed_and_roles_enforced(reporter):
    assert db.users.find_one({"username": "reporter"})["password_hash"].startswith("$2")
    assert client.post("/api/assignments", json={}, headers=reporter).status_code == 403
    assert client.get("/api/incidents/000000000000000000000000/recommendations").status_code == 401


def test_nosql_injection_in_login_is_rejected():
    r = client.post("/api/auth/login", json={"username": {"$ne": None}, "password": {"$ne": None}})
    assert r.status_code == 422


# ---------------------------------------------------------------- incident reporting
def test_report_incident(reporter):
    body = {"title": "Gas leak at market", "description": "Strong smell of gas near stalls", "category": "fire",
            "priority": "high", "location": {"lat": 10.30, "lng": 123.90, "address": "Carbon Market"},
            "people_affected": 30, "required_resources": [{"type": "fire_truck", "quantity": 1}]}
    r = client.post("/api/incidents", json=body, headers=reporter)
    assert r.status_code == 201
    doc = db.incidents.find_one({"_id": ObjectId(r.json()["id"])})
    assert doc["status"] == "reported" and doc["required_skills"] == ["firefighting", "first_aid"]
    assert db.incident_logs.count_documents({"incident_id": doc["_id"]}) == 1


def test_incident_validation(reporter):
    bad = {"title": "X", "description": "short", "category": "alien", "priority": "urgent",
           "location": {"lat": 200, "lng": 0, "address": "?"}}
    assert client.post("/api/incidents", json=bad, headers=reporter).status_code == 422


def test_database_validator_backs_up_the_api():
    from pymongo.errors import WriteError
    with pytest.raises(WriteError):
        db.incidents.insert_one({"title": "bad", "category": "fire", "priority": "nope"})


# ---------------------------------------------------------------- resources & recommendation
def test_resource_availability_listed():
    res = {r["name"]: r for r in client.get("/api/resources").json()}
    assert res["Medical kit"]["available"] == res["Medical kit"]["total"] == 20


def test_recommendation_ranks_qualified_nearby_responder(dispatcher):
    r = client.get(f"/api/incidents/{incident_id('Kitchen fire in apartment')}/recommendations", headers=dispatcher).json()
    assert "Recommendation only" in r["notice"]
    assert r["recommended"][0]["responder"]["name"] == "Fire Crew Bravo"
    assert r["recommended"][0]["missing_skills"] == []


# ---------------------------------------------------------------- assignment transaction
def test_assignment_commits(dispatcher):
    iid, rid, kit = incident_id("Elderly fall at home"), responder_id("Medic Team Alpha"), resource("medical_kit")
    r = client.post("/api/assignments", json={"incident_id": iid, "responder_id": rid,
                                              "resources": [{"resource_id": str(kit["_id"]), "quantity": 2}]},
                    headers=dispatcher)
    assert r.status_code == 201 and r.json()["status"] == "committed"
    assert db.responders.find_one({"_id": ObjectId(rid)})["status"] == "assigned"
    assert resource("medical_kit")["available"] == kit["available"] - 2
    assert db.incidents.find_one({"_id": ObjectId(iid)})["status"] == "assigned"
    assert db.assignments.count_documents({"incident_id": ObjectId(iid), "status": "active"}) == 1


def test_duplicate_assignment_prevented(dispatcher):
    iid, rid = incident_id("Elderly fall at home"), responder_id("Medic Team Alpha")
    r = client.post("/api/assignments", json={"incident_id": iid, "responder_id": rid}, headers=dispatcher)
    assert r.status_code == 409 and r.json()["detail"]["status"] == "aborted"
    assert db.assignments.count_documents({"incident_id": ObjectId(iid), "status": "active"}) == 1


def test_unique_index_blocks_duplicates_even_without_the_api():
    from pymongo.errors import DuplicateKeyError
    a = db.assignments.find_one({"status": "active"})
    with pytest.raises(DuplicateKeyError):
        db.assignments.insert_one({k: v for k, v in a.items() if k != "_id"})


def test_insufficient_resources_abort(dispatcher):
    iid, rid, boat = incident_id("Rising flood water"), responder_id("Water Rescue Charlie"), resource("rescue_boat")
    r = client.post("/api/assignments", json={"incident_id": iid, "responder_id": rid,
                                              "resources": [{"resource_id": str(boat["_id"]), "quantity": 5}]},
                    headers=dispatcher)
    assert r.status_code == 409 and "Not enough" in r.json()["detail"]["error"]
    assert db.responders.find_one({"_id": ObjectId(rid)})["status"] == "available"


def test_abort_leaves_no_partial_writes(dispatcher):
    iid, rid = incident_id("Rising flood water"), responder_id("Water Rescue Charlie")
    before_assignments = db.assignments.count_documents({})
    r = client.post("/api/transactions/demo", json={"mode": "abort", "incident_id": iid, "responder_id": rid},
                    headers=dispatcher).json()
    assert r["status"] == "aborted" and "121" in r["error"]
    steps = [s["step"] for s in r["log"]]
    assert "Create assignment" in steps and "Update responder status" in steps and steps[-1] == "ABORT"
    # Those two writes happened inside the transaction, but were discarded:
    assert r["changed_fields"] == {} and r["verified"] is True
    assert db.assignments.count_documents({}) == before_assignments
    assert db.responders.find_one({"_id": ObjectId(rid)})["status"] == "available"


def test_commit_demo(dispatcher):
    iid, rid = incident_id("Rising flood water"), responder_id("Water Rescue Charlie")
    r = client.post("/api/transactions/demo", json={"mode": "commit", "incident_id": iid, "responder_id": rid},
                    headers=dispatcher).json()
    assert r["status"] == "committed" and r["verified"] is True
    assert r["changed_fields"]["responder_status"] == {"before": "available", "after": "assigned"}
    assert r["changed_fields"]["resources_available.Medical kit"]["after"] == \
        r["changed_fields"]["resources_available.Medical kit"]["before"] - 1


def test_complete_assignment_releases_responder_and_resources(dispatcher):
    a = db.assignments.find_one({"status": "active", "resources.0": {"$exists": True}})
    kit_before = resource("medical_kit")["available"]
    qty = a["resources"][0]["quantity"]
    r = client.patch(f"/api/assignments/{a['_id']}", json={"status": "completed"}, headers=dispatcher)
    assert r.status_code == 200
    assert db.responders.find_one({"_id": a["responder_id"]})["status"] == "available"
    assert resource("medical_kit")["available"] == kit_before + qty


def test_incident_history_and_stats(dispatcher):
    detail = client.get(f"/api/incidents/{incident_id('Elderly fall at home')}").json()
    assert len(detail["logs"]) >= 2 and detail["assignments"]
    assert client.get("/api/stats").json()["open_incidents"] >= 4


def test_admin_crud_resources(admin):
    r = client.post("/api/resources", json={"type": "generator", "name": "Mobile generator", "station": "Depot 2",
                                            "total": 3}, headers=admin)
    assert r.status_code == 201 and r.json()["available"] == 3
    rid = r.json()["id"]
    assert client.patch(f"/api/resources/{rid}", json={"total": 5}, headers=admin).json()["available"] == 5
    assert client.delete(f"/api/resources/{rid}", headers=admin).status_code == 204
