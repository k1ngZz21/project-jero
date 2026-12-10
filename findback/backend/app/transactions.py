"""Claim approval as one MySQL transaction, with a step-by-step execution log.

Steps (match docs/DIAGRAMS.md, "FindBack transaction flowchart"):
  1. START TRANSACTION
  2. Lock the claim and the found item (SELECT ... FOR UPDATE); verify the item is not already claimed
  3. Update the claim to 'approved'; reject the other pending claims on the same item
  4. Update the found item to 'claimed' (and the linked lost report to 'recovered')
  5. Insert an item_recovery_logs row
  6. COMMIT, or ROLLBACK if any step fails

fail_at="recovery_log" makes step 5 insert a row whose performed_by user does not exist.
MySQL itself rejects it (error 1452, foreign key), so the ROLLBACK shown in the demo is real.
"""
import time

import pymysql

from . import db


class TxFailed(Exception):
    """Raised inside a transaction to force the ROLLBACK path."""


class TxLog:
    def __init__(self) -> None:
        self.steps: list[dict] = []
        self._t0 = time.perf_counter()

    def add(self, step: str, detail: str, ok: bool = True) -> None:
        self.steps.append({
            "n": len(self.steps) + 1,
            "step": step,
            "detail": detail,
            "ok": ok,
            "ms": round((time.perf_counter() - self._t0) * 1000, 1),
        })


def snapshot(claim_id: int) -> dict | None:
    """Read current values with a NEW connection, so the result shows what is really stored."""
    conn = db.connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, status, found_item_id, lost_item_id, reviewed_by, reviewed_at "
                        "FROM item_claims WHERE id=%s", (claim_id,))
            claim = cur.fetchone()
            if not claim:
                return None
            cur.execute("SELECT id, title, status FROM found_items WHERE id=%s", (claim["found_item_id"],))
            found = cur.fetchone()
            lost = None
            if claim["lost_item_id"]:
                cur.execute("SELECT id, title, status FROM lost_items WHERE id=%s", (claim["lost_item_id"],))
                lost = cur.fetchone()
            cur.execute("SELECT COUNT(*) AS n FROM item_recovery_logs WHERE found_item_id=%s",
                        (claim["found_item_id"],))
            logs = cur.fetchone()["n"]
            cur.execute("SELECT COUNT(*) AS n FROM item_claims WHERE found_item_id=%s AND status='pending'",
                        (claim["found_item_id"],))
            pending = cur.fetchone()["n"]
        return {
            "claim_status": claim["status"],
            "claim_reviewed_at": claim["reviewed_at"].isoformat() if claim["reviewed_at"] else None,
            "found_item_status": found["status"],
            "lost_item_status": lost["status"] if lost else None,
            "recovery_log_rows": logs,
            "pending_claims_on_item": pending,
        }
    finally:
        conn.close()


def approve_claim(conn, claim_id: int, admin_id: int, note: str | None,
                  fail_at: str | None = None) -> dict:
    log = TxLog()
    try:
        conn.begin()
        log.add("START TRANSACTION", "InnoDB, isolation REPEATABLE READ")

        with conn.cursor() as cur:
            cur.execute("SELECT * FROM item_claims WHERE id=%s FOR UPDATE", (claim_id,))
            claim = cur.fetchone()
            if not claim:
                raise TxFailed(f"Claim {claim_id} does not exist")
            if claim["status"] != "pending":
                raise TxFailed(f"Claim {claim_id} is already {claim['status']}")
            cur.execute("SELECT id, status FROM found_items WHERE id=%s FOR UPDATE", (claim["found_item_id"],))
            item = cur.fetchone()
            if item["status"] in ("claimed", "returned"):
                raise TxFailed(f"Found item {item['id']} is already {item['status']}")
            log.add("Verify item not claimed",
                    f"SELECT ... FOR UPDATE: claim pending, found item #{item['id']} is '{item['status']}'")

            cur.execute("UPDATE item_claims SET status='approved', reviewed_by=%s, reviewed_at=NOW(), "
                        "review_note=%s WHERE id=%s AND status='pending'", (admin_id, note, claim_id))
            if cur.rowcount != 1:
                raise TxFailed("Claim changed by another user")
            cur.execute("UPDATE item_claims SET status='rejected', reviewed_by=%s, reviewed_at=NOW(), "
                        "review_note='Another claim for this item was approved' "
                        "WHERE found_item_id=%s AND status='pending' AND id<>%s",
                        (admin_id, claim["found_item_id"], claim_id))
            log.add("Update claim status", f"claim #{claim_id} -> approved; {cur.rowcount} competing claim(s) -> rejected")

            cur.execute("UPDATE found_items SET status='claimed' WHERE id=%s", (claim["found_item_id"],))
            detail = f"found item #{claim['found_item_id']} -> claimed"
            if claim["lost_item_id"]:
                cur.execute("UPDATE lost_items SET status='recovered' WHERE id=%s", (claim["lost_item_id"],))
                detail += f"; lost report #{claim['lost_item_id']} -> recovered"
            log.add("Update recovery status", detail)

            performer = 0 if fail_at == "recovery_log" else admin_id
            cur.execute("INSERT INTO item_recovery_logs (found_item_id, claim_id, action, performed_by, notes) "
                        "VALUES (%s,%s,'claim_approved',%s,%s)",
                        (claim["found_item_id"], claim_id, performer, note))
            log.add("Insert recovery log", f"item_recovery_logs row #{cur.lastrowid}")

        conn.commit()
        log.add("COMMIT", "All changes saved")
        return {"status": "committed", "log": log.steps}
    except (TxFailed, pymysql.MySQLError) as exc:
        message = exc.args[1] if isinstance(exc, pymysql.MySQLError) and len(exc.args) > 1 else str(exc)
        code = exc.args[0] if isinstance(exc, pymysql.MySQLError) else None
        log.add("Error", f"MySQL error {code}: {message}" if code else message, ok=False)
        conn.rollback()
        log.add("ROLLBACK", "Every change made in this transaction was undone", ok=False)
        return {"status": "rolled_back", "error": message, "log": log.steps}


def reject_claim(conn, claim_id: int, admin_id: int, note: str | None) -> dict:
    log = TxLog()
    try:
        conn.begin()
        log.add("START TRANSACTION", "")
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM item_claims WHERE id=%s FOR UPDATE", (claim_id,))
            claim = cur.fetchone()
            if not claim:
                raise TxFailed(f"Claim {claim_id} does not exist")
            if claim["status"] != "pending":
                raise TxFailed(f"Claim {claim_id} is already {claim['status']}")
            cur.execute("UPDATE item_claims SET status='rejected', reviewed_by=%s, reviewed_at=NOW(), review_note=%s "
                        "WHERE id=%s", (admin_id, note, claim_id))
            log.add("Update claim status", f"claim #{claim_id} -> rejected")
            cur.execute("SELECT COUNT(*) AS n FROM item_claims WHERE found_item_id=%s AND status='pending'",
                        (claim["found_item_id"],))
            if cur.fetchone()["n"] == 0:
                cur.execute("UPDATE found_items SET status='available' WHERE id=%s AND status='claim_pending'",
                            (claim["found_item_id"],))
                log.add("Update item status", f"found item #{claim['found_item_id']} -> available (no claims left)")
            cur.execute("INSERT INTO item_recovery_logs (found_item_id, claim_id, action, performed_by, notes) "
                        "VALUES (%s,%s,'claim_rejected',%s,%s)", (claim["found_item_id"], claim_id, admin_id, note))
            log.add("Insert recovery log", f"row #{cur.lastrowid}")
        conn.commit()
        log.add("COMMIT", "")
        return {"status": "committed", "log": log.steps}
    except (TxFailed, pymysql.MySQLError) as exc:
        message = exc.args[1] if isinstance(exc, pymysql.MySQLError) and len(exc.args) > 1 else str(exc)
        log.add("Error", message, ok=False)
        conn.rollback()
        log.add("ROLLBACK", "", ok=False)
        return {"status": "rolled_back", "error": message, "log": log.steps}
