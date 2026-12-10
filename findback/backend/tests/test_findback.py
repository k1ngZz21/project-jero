"""FindBack API tests. They run against the real MySQL test database `findback_test`.

Run from findback/backend:  ..\\..\\.venv\\Scripts\\python -m pytest -v
"""
import os
import subprocess
import tempfile
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
os.environ["FINDBACK_MYSQL_DATABASE"] = "findback_test"  # must be set before the app is imported
os.environ["FINDBACK_UPLOAD_DIR"] = tempfile.mkdtemp(prefix="findback-test-uploads-")
subprocess.run([sys.executable, "setup_db.py", "--reset-test"], cwd=HERE, check=True)

from fastapi.testclient import TestClient  # noqa: E402

from app import config  # noqa: E402
from app.db import connect  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def login(email: str, password: str) -> dict:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def admin():
    return login("admin@findback.local", "Admin@123")


@pytest.fixture(scope="module")
def maria():
    return login("maria@findback.local", "User@1234")


@pytest.fixture(scope="module")
def juan():
    return login("juan@findback.local", "User@1234")


def db_value(sql: str, args=()):
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            row = cur.fetchone()
            return next(iter(row.values())) if row else None
    finally:
        conn.close()


def test_uses_test_database():
    assert config.MYSQL_DATABASE == "findback_test"
    assert client.get("/api/health").json()["schema"] == "findback_test"


# ---------------------------------------------------------------- auth & security
def test_register_hashes_password_and_rejects_duplicates():
    r = client.post("/api/auth/register", json={"full_name": "Test User", "email": "t1@x.com", "password": "Secret123"})
    assert r.status_code == 201
    stored = db_value("SELECT password_hash FROM users WHERE email=%s", ("t1@x.com",))
    assert stored.startswith("$2") and "Secret123" not in stored
    assert client.post("/api/auth/register", json={"full_name": "Dup", "email": "t1@x.com",
                                                   "password": "Secret123"}).status_code == 409


def test_login_wrong_password_401():
    assert client.post("/api/auth/login", json={"email": "maria@findback.local", "password": "nope"}).status_code == 401


def test_protected_routes_need_login():
    assert client.post("/api/lost", json={}).status_code == 401
    assert client.get("/api/claims").status_code == 401


def test_users_cannot_use_admin_routes(maria):
    assert client.get("/api/claims", headers=maria).status_code == 403
    assert client.post("/api/claims/1/approve", json={"verification_confirmed": True}, headers=maria).status_code == 403


def test_sql_injection_in_search_is_treated_as_text():
    r = client.get("/api/lost", params={"q": "' OR 1=1 -- "})
    assert r.status_code == 200 and r.json() == []
    assert db_value("SELECT COUNT(*) FROM lost_items") >= 4  # table untouched


def test_public_found_list_hides_private_fields():
    item = client.get("/api/found").json()[0]
    assert "hidden_details" not in item and "storage_location" not in item and "user_id" not in item


# ---------------------------------------------------------------- reporting
def test_report_lost_item(maria):
    body = {"category_id": 1, "title": "Silver laptop", "description": "Dell XPS 13 silver with stickers",
            "color": "silver", "location": "Library 2nd floor", "date_lost": str(date.today())}
    r = client.post("/api/lost", json=body, headers=maria)
    assert r.status_code == 201
    assert r.json()["status"] == "open"
    assert db_value("SELECT title FROM lost_items WHERE id=%s", (r.json()["id"],)) == "Silver laptop"


def test_report_found_item(juan):
    body = {"category_id": 1, "title": "Laptop found", "description": "Silver Dell laptop with stickers",
            "color": "silver", "location": "Library 2nd floor", "date_found": str(date.today()),
            "hidden_details": "Sticker of a cat", "storage_location": "Shelf 9"}
    r = client.post("/api/found", json=body, headers=juan)
    assert r.status_code == 201 and r.json()["status"] == "available"


def test_report_validation(maria):
    r = client.post("/api/lost", json={"category_id": 1, "title": "x", "description": "short", "location": "L",
                                       "date_lost": str(date.today() + timedelta(days=2))}, headers=maria)
    assert r.status_code == 422
    r = client.post("/api/lost", json={"category_id": 999, "title": "Phone", "description": "A blue phone",
                                       "location": "Gym", "date_lost": str(date.today())}, headers=maria)
    assert r.status_code == 422


def test_search_and_filter():
    assert all(i["category_id"] == 2 for i in client.get("/api/found", params={"category_id": 2}).json())
    assert any("wallet" in i["title"].lower() for i in client.get("/api/lost", params={"q": "wallet"}).json())


def test_update_and_delete_permissions(maria, juan):
    lost_id = client.post("/api/lost", json={"category_id": 5, "title": "Red cap", "description": "Red baseball cap",
                                             "location": "Field", "date_lost": str(date.today())}, headers=maria).json()["id"]
    assert client.patch(f"/api/lost/{lost_id}", json={"color": "red"}, headers=juan).status_code == 403
    assert client.patch(f"/api/lost/{lost_id}", json={"color": "red"}, headers=maria).json()["color"] == "red"
    assert client.delete(f"/api/lost/{lost_id}", headers=maria).status_code == 204
    assert client.get(f"/api/lost/{lost_id}").status_code == 404


def test_photo_upload_validation(maria):
    assert client.post("/api/lost/1/photo", files={"file": ("a.png", PNG, "image/png")}, headers=maria).status_code == 200
    # Wrong content (a script renamed to .png) is refused by checking the bytes
    r = client.post("/api/lost/1/photo", files={"file": ("evil.png", b"<script>alert(1)</script>", "image/png")}, headers=maria)
    assert r.status_code == 415
    big = PNG + b"\x00" * (5 * 1024 * 1024)
    assert client.post("/api/lost/1/photo", files={"file": ("big.png", big, "image/png")}, headers=maria).status_code == 413


# ---------------------------------------------------------------- matching
def test_matching_ranks_the_right_item_first():
    r = client.get("/api/lost/1/matches").json()
    assert "not proof of ownership" in r["notice"]
    top = r["matches"][0]
    assert top["found_item"]["title"] == "Black phone with blue case"
    assert top["score"] >= 70 and top["breakdown"]["category"] == 35


def test_matching_excludes_unrelated_items():
    titles = [m["found_item"]["title"] for m in client.get("/api/lost/3/matches").json()["matches"]]
    assert "Key ring with red tag" in titles and "Blue hoodie" not in titles


# ---------------------------------------------------------------- claims and the transaction
def test_claim_requires_verification_confirmation(admin):
    r = client.post("/api/claims/1/approve", json={"verification_confirmed": False}, headers=admin)
    assert r.status_code == 422


def test_claim_approval_commits(admin):
    r = client.post("/api/claims/1/approve", json={"verification_confirmed": True, "note": "Wallpaper matched"}, headers=admin)
    assert r.status_code == 200 and r.json()["status"] == "committed"
    assert [s["step"] for s in r.json()["log"]][-1] == "COMMIT"
    assert db_value("SELECT status FROM item_claims WHERE id=1") == "approved"
    assert db_value("SELECT status FROM found_items WHERE id=1") == "claimed"
    assert db_value("SELECT status FROM lost_items WHERE id=1") == "recovered"
    assert db_value("SELECT COUNT(*) FROM item_recovery_logs WHERE claim_id=1 AND action='claim_approved'") == 1


def test_cannot_approve_already_claimed_item(admin, juan):
    # A second claim on the now-claimed item is refused at creation...
    r = client.post("/api/claims", json={"found_item_id": 1, "verification_details": "It is mine I promise"}, headers=juan)
    assert r.status_code == 409
    # ...and re-approving the same claim rolls back.
    r = client.post("/api/claims/1/approve", json={"verification_confirmed": True}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["status"] == "rolled_back"


def test_claim_rejection(admin):
    r = client.post("/api/claims/2/reject", json={"note": "Card name did not match"}, headers=admin)
    assert r.status_code == 200
    assert db_value("SELECT status FROM item_claims WHERE id=2") == "rejected"
    assert db_value("SELECT status FROM found_items WHERE id=2") == "available"


def test_claimant_cannot_claim_own_found_item(juan):
    # Found item #5 (blue hoodie) was reported by Juan himself.
    r = client.post("/api/claims", json={"found_item_id": 5, "verification_details": "Testing my own item"}, headers=juan)
    assert r.status_code == 409


def test_claim_private_data_only_for_admin(maria, admin):
    cid = client.post("/api/claims", json={"found_item_id": 4, "verification_details": "Toyota key, red tag, mine"},
                      headers=maria).json()["id"]
    assert all("verification_details" not in c for c in client.get("/api/claims/mine", headers=maria).json())
    admin_view = [c for c in client.get("/api/claims", headers=admin).json() if c["id"] == cid][0]
    assert admin_view["verification_details"] and admin_view["hidden_details"] == "Toyota logo on key"


def test_rollback_leaves_no_partial_changes(admin):
    cid = client.post("/api/transactions/demo-claim", headers=admin).json()["claim_id"]
    r = client.post("/api/transactions/demo", json={"claim_id": cid, "mode": "rollback"}, headers=admin).json()
    assert r["status"] == "rolled_back"
    assert "foreign key constraint" in r["error"].lower()
    assert r["changed_fields"] == {} and r["verified"] is True
    # Steps 3 and 4 had run before the failure; none of them were saved.
    assert db_value("SELECT status FROM item_claims WHERE id=%s", (cid,)) == "pending"
    assert db_value("SELECT f.status FROM found_items f JOIN item_claims k ON k.found_item_id=f.id WHERE k.id=%s", (cid,)) == "claim_pending"
    assert db_value("SELECT COUNT(*) FROM item_recovery_logs WHERE claim_id=%s", (cid,)) == 0


def test_commit_demo_changes_database(admin):
    cid = client.post("/api/transactions/demo-claim", headers=admin).json()["claim_id"]
    r = client.post("/api/transactions/demo", json={"claim_id": cid, "mode": "commit"}, headers=admin).json()
    assert r["status"] == "committed" and r["verified"] is True
    assert r["changed_fields"]["claim_status"] == {"before": "pending", "after": "approved"}
    assert r["changed_fields"]["found_item_status"] == {"before": "claim_pending", "after": "claimed"}
    assert r["changed_fields"]["recovery_log_rows"]["after"] == r["changed_fields"]["recovery_log_rows"]["before"] + 1


def test_history_and_stats(maria):
    h = client.get("/api/history", headers=maria).json()
    assert h["lost"] and "claims" in h
    assert client.get("/api/stats").json()["lost_recovered"] >= 1
