"""QueueWise API tests against a separate SQLite file, data/queuewise_test.db.

Run from queuewise/backend:  ..\\..\\.venv\\Scripts\\python -m pytest -v
"""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
TEST_DB = HERE / "data" / "queuewise_test.db"
os.environ["QUEUEWISE_DB_PATH"] = str(TEST_DB)  # before importing the app
subprocess.run([sys.executable, "setup_db.py", "--db", str(TEST_DB), "--reset"], cwd=HERE, check=True)

from fastapi.testclient import TestClient  # noqa: E402

from app import config  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)


def q(sql: str, args=()):
    conn = sqlite3.connect(TEST_DB)
    try:
        return conn.execute(sql, args).fetchone()[0]
    finally:
        conn.close()


@pytest.fixture(scope="module")
def staff():
    r = client.post("/api/auth/login", json={"username": "staff", "password": "Staff@123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def admin():
    r = client.post("/api/auth/login", json={"username": "admin", "password": "Admin@123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def serve(counter: int, headers) -> dict:
    r = client.post(f"/api/counters/{counter}/serve-next", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_uses_test_file():
    assert config.DB_PATH == TEST_DB
    assert client.get("/api/health").json()["file"] == "queuewise_test.db"


def test_staff_routes_need_login():
    assert client.post("/api/counters/1/serve-next").status_code == 401
    assert client.get("/api/history").status_code == 401


# ---------------------------------------------------------------- ticket generation
def test_generate_standard_ticket():
    r = client.post("/api/tickets", json={"name": "Ana", "category_id": 2})
    assert r.status_code == 201
    t = r.json()
    assert t["ticket_number"] == "B-003" and t["queue_type"] == "standard" and t["status"] == "waiting"
    assert t["wait"]["estimated_wait_minutes"] is not None and "customer_name" not in t


def test_generate_priority_ticket():
    t = client.post("/api/tickets", json={"name": "Lolo Ben", "category_id": 2, "priority_type": "senior"}).json()
    assert t["queue_type"] == "priority"


def test_ticket_validation():
    assert client.post("/api/tickets", json={"name": "", "category_id": 1}).status_code == 422
    assert client.post("/api/tickets", json={"name": "X", "category_id": 99}).status_code == 422
    assert client.post("/api/tickets", json={"name": "X", "category_id": 1, "priority_type": "vip"}).status_code == 422


# ---------------------------------------------------------------- prioritization
def test_anti_starvation_rule_first(staff):
    # Seed: A-001 is a standard ticket waiting 35 min (limit 30), even though priority tickets wait.
    r = serve(1, staff)
    assert r["ticket"] == "A-001" and r["reason"].startswith("Rule 1")


def test_priority_tickets_then_standard_turn(staff):
    first, second = serve(1, staff), serve(1, staff)
    assert (first["ticket"], second["ticket"]) == ("A-002", "A-004")  # priority, ratio 2
    assert first["reason"].startswith("Rule 2") and second["reason"].startswith("Rule 2")
    # A new priority ticket arrives, but 2 priority tickets were served in a row: standard turn.
    client.post("/api/tickets", json={"name": "Late senior", "category_id": 1, "priority_type": "senior"})
    third = serve(1, staff)
    assert third["ticket"] == "A-003" and third["reason"].startswith("Rule 3")
    assert q("SELECT priority_streak FROM service_counters WHERE id=1") == 0  # streak reset: A-006 is next


def test_priority_rules_are_configurable(admin):
    r = client.patch("/api/categories/1", json={"priority_ratio": 3, "max_wait_minutes": 60}, headers=admin)
    assert r.json()["priority_ratio"] == 3 and r.json()["max_wait_minutes"] == 60
    assert client.patch("/api/categories/1", json={"priority_ratio": 0}, headers=admin).status_code == 422


# ---------------------------------------------------------------- serving, skip, recall, cancel
def test_serving_completes_previous_ticket(staff):
    assert q("SELECT status FROM queue_tickets WHERE ticket_number='A-001'") == "served"
    assert q("SELECT ticket_number FROM queue_tickets t JOIN service_counters s ON s.current_ticket_id=t.id "
             "WHERE s.id=1") == "A-003"


def test_skip_and_recall(staff):
    tid = q("SELECT id FROM queue_tickets WHERE ticket_number='A-003'")
    assert client.post(f"/api/tickets/{tid}/skip", headers=staff).json()["status"] == "skipped"
    assert q("SELECT current_ticket_id FROM service_counters WHERE id=1") is None
    t = client.post(f"/api/tickets/{tid}/recall", headers=staff).json()
    assert t["status"] == "waiting" and t["recall_count"] == 1


def test_cancel(staff):
    tid = q("SELECT id FROM queue_tickets WHERE ticket_number='A-005'")
    assert client.post(f"/api/tickets/{tid}/cancel", headers=staff).json()["status"] == "cancelled"
    assert client.post(f"/api/tickets/{tid}/cancel", headers=staff).status_code == 409


def test_queue_history_records_every_step(staff):
    tid = q("SELECT id FROM queue_tickets WHERE ticket_number='A-003'")
    actions = [h["action"] for h in client.get("/api/history", params={"ticket_id": tid}, headers=staff).json()]
    assert actions == ["issued", "called", "skipped", "recalled"]


def test_two_counters_never_get_the_same_ticket(staff):
    a, b = serve(2, staff), serve(3, staff)
    assert a["ticket_id"] != b["ticket_id"]


# ---------------------------------------------------------------- transaction COMMIT / ROLLBACK
def test_rollback_leaves_no_partial_changes(staff):
    history_before = q("SELECT COUNT(*) FROM queue_history")
    waiting_before = q("SELECT COUNT(*) FROM queue_tickets WHERE status='waiting'")
    r = client.post("/api/transactions/demo", json={"mode": "rollback", "counter_id": 1}, headers=staff).json()
    assert r["status"] == "rolled_back" and "CHECK constraint failed" in r["error"]
    steps = [s["step"] for s in r["log"]]
    assert "Update ticket status" in steps and "Update counter assignment" in steps and steps[-1] == "ROLLBACK"
    assert r["changed_fields"] == {} and r["verified"] is True
    assert q("SELECT COUNT(*) FROM queue_history") == history_before
    assert q("SELECT COUNT(*) FROM queue_tickets WHERE status='waiting'") == waiting_before


def test_commit_demo(staff):
    r = client.post("/api/transactions/demo", json={"mode": "commit", "counter_id": 1}, headers=staff).json()
    assert r["status"] == "committed" and r["verified"] is True
    assert r["changed_fields"]["tickets_waiting"]["after"] == r["changed_fields"]["tickets_waiting"]["before"] - 1
    assert r["changed_fields"]["queue_history_rows"]["after"] > r["changed_fields"]["queue_history_rows"]["before"]


def test_statistics(staff):
    s = client.get("/api/statistics").json()
    assert s["totals"]["tickets_served"] >= 1 and s["totals"]["tickets_issued"] >= 10
    assert any(r["code"] == "A" and r["tickets_skipped"] == 0 for r in s["per_category"])


def test_display_board_is_public():
    board = client.get("/api/queue").json()
    assert len(board["rules"]) == 4 and board["counters"] and "customer_id" not in (board["waiting"] or [{}])[0]
