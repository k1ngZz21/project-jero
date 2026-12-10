"""Dynamic Queue Prioritization and the serve-next transaction.

Selection rule for a counter (applied in this order, and returned to the caller as `reason`):
  1. Anti-starvation: if a STANDARD ticket has waited at least its category's max_wait_minutes,
     the longest-waiting such ticket is served next.
  2. Priority turn: if PRIORITY tickets are waiting, priority is enabled for the category, and this
     counter has served fewer than priority_ratio priority tickets in a row, the oldest priority ticket.
  3. Standard turn: otherwise the oldest standard ticket (and that resets the counter's streak).
  4. If only one kind is waiting, the oldest ticket of that kind.
Within each group, tickets are served first-come, first-served by issue time.

Serve-next transaction (match docs/DIAGRAMS.md, "QueueWise transaction flowchart"):
  1. BEGIN IMMEDIATE (takes SQLite's write lock, so two counters cannot pick the same ticket)
  2. Select the next eligible ticket with the rule above
  3. Update the ticket to 'serving'
  4. Update the counter: finish its previous ticket, point it at the new one, update the streak
  5. Insert a queue_history row (and update service_statistics)
  6. COMMIT, or ROLLBACK if any step fails

fail_at="history" inserts a history row with action 'teleported'. The CHECK constraint on
queue_history.action rejects it, SQLite raises IntegrityError, and the ROLLBACK is real.
"""
import sqlite3
import time
from datetime import datetime

from .db import connect, one, rows

FMT = "%Y-%m-%d %H:%M:%S"


def now_s() -> str:
    return datetime.now().strftime(FMT)


def today() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def minutes_since(ts: str) -> float:
    return (datetime.now() - datetime.strptime(ts, FMT)).total_seconds() / 60


class TxFailed(Exception):
    pass


class TxLog:
    def __init__(self) -> None:
        self.steps: list[dict] = []
        self._t0 = time.perf_counter()

    def add(self, step: str, detail: str, ok: bool = True) -> None:
        self.steps.append({"n": len(self.steps) + 1, "step": step, "detail": detail, "ok": ok,
                           "ms": round((time.perf_counter() - self._t0) * 1000, 1)})


# ---------------------------------------------------------------- selection rule
def waiting_for_counter(conn, counter: dict) -> list[dict]:
    sql = ("SELECT t.*, c.code, c.name AS category, c.priority_enabled, c.priority_ratio, c.max_wait_minutes "
           "FROM queue_tickets t JOIN service_categories c ON c.id=t.category_id "
           "WHERE t.status='waiting' AND t.service_date=?")
    args: list = [today()]
    if counter.get("category_id"):
        sql += " AND t.category_id=?"
        args.append(counter["category_id"])
    return rows(conn.execute(sql + " ORDER BY t.issued_at, t.id", args))


def pick_next(tickets: list[dict], priority_streak: int) -> tuple[dict | None, str]:
    standard = [t for t in tickets if t["queue_type"] == "standard"]
    priority = [t for t in tickets if t["queue_type"] == "priority" and t["priority_enabled"]]
    # Priority tickets in a category where priority is switched off queue as standard ones.
    standard += [t for t in tickets if t["queue_type"] == "priority" and not t["priority_enabled"]]
    standard.sort(key=lambda t: (t["issued_at"], t["id"]))
    if not standard and not priority:
        return None, "No tickets waiting"
    starving = [t for t in standard if minutes_since(t["issued_at"]) >= t["max_wait_minutes"]]
    if starving:
        t = starving[0]
        return t, (f"Rule 1 (anti-starvation): standard ticket {t['ticket_number']} waited "
                   f"{minutes_since(t['issued_at']):.0f} min, limit {t['max_wait_minutes']} min")
    if priority and standard:
        ratio = priority[0]["priority_ratio"]
        if priority_streak < ratio:
            return priority[0], (f"Rule 2 (priority turn): {priority_streak} of {ratio} priority tickets "
                                 f"served in a row at this counter")
        return standard[0], f"Rule 3 (standard turn): {ratio} priority tickets were served in a row"
    if priority:
        return priority[0], "Rule 4: only priority tickets are waiting"
    return standard[0], "Rule 4: only standard tickets are waiting"


def predicted_order(conn, category_id: int | None = None) -> list[dict]:
    """Simulates the rule for one virtual counter to show the expected order on the display board."""
    tickets = waiting_for_counter(conn, {"category_id": category_id})
    order, streak = [], 0
    while tickets:
        t, _ = pick_next(tickets, streak)
        order.append(t)
        tickets = [x for x in tickets if x["id"] != t["id"]]
        streak = streak + 1 if t["queue_type"] == "priority" and t["priority_enabled"] else 0
    return order


def avg_service_minutes(conn, category_id: int) -> tuple[float, str]:
    cat = one(conn.execute("SELECT avg_service_minutes FROM service_categories WHERE id=?", (category_id,)))
    hist = one(conn.execute(
        "SELECT SUM(tickets_served) n, SUM(total_service_seconds) s FROM service_statistics "
        "WHERE category_id=? AND service_date >= date('now','localtime','-7 days')", (category_id,)))
    if hist and hist["n"] and hist["n"] >= 5 and hist["s"]:
        return round(hist["s"] / hist["n"] / 60, 1), f"average of last 7 days ({hist['n']} served)"
    return cat["avg_service_minutes"], "configured service time"


def estimate_wait(conn, ticket: dict) -> dict:
    order = predicted_order(conn, ticket["category_id"])
    ids = [t["id"] for t in order]
    ahead = ids.index(ticket["id"]) if ticket["id"] in ids else 0
    counters = one(conn.execute(
        "SELECT COUNT(*) n FROM service_counters WHERE status='open' AND (category_id IS NULL OR category_id=?)",
        (ticket["category_id"],)))["n"]
    minutes, basis = avg_service_minutes(conn, ticket["category_id"])
    est = round(ahead * minutes / max(counters, 1)) if counters else None
    return {"position": ahead + 1, "ahead": ahead, "open_counters": counters, "avg_service_minutes": minutes,
            "estimated_wait_minutes": est, "basis": basis}


def _bump_stats(conn, category_id: int, **inc) -> None:
    conn.execute("INSERT INTO service_statistics (service_date, category_id) VALUES (?,?) "
                 "ON CONFLICT(service_date, category_id) DO NOTHING", (today(), category_id))
    sets = ", ".join(f"{k}={k}+?" for k in inc)
    conn.execute(f"UPDATE service_statistics SET {sets} WHERE service_date=? AND category_id=?",
                 (*inc.values(), today(), category_id))


def _finish_current(conn, counter: dict, log: TxLog | None) -> None:
    if not counter["current_ticket_id"]:
        return
    cur = one(conn.execute("SELECT * FROM queue_tickets WHERE id=?", (counter["current_ticket_id"],)))
    if cur and cur["status"] == "serving":
        conn.execute("UPDATE queue_tickets SET status='served', completed_at=? WHERE id=?", (now_s(), cur["id"]))
        conn.execute("INSERT INTO queue_history (ticket_id, counter_id, action) VALUES (?,?,'completed')",
                     (cur["id"], counter["id"]))
        service_s = int(minutes_since(cur["called_at"]) * 60) if cur["called_at"] else 0
        _bump_stats(conn, cur["category_id"], tickets_served=1, total_service_seconds=max(service_s, 0))
        if log:
            log.add("Finish previous ticket", f"{cur['ticket_number']} -> served ({service_s}s)")


# ---------------------------------------------------------------- serve-next transaction
def serve_next(conn: sqlite3.Connection, counter_id: int, fail_at: str | None = None) -> dict:
    log = TxLog()
    try:
        conn.execute("BEGIN IMMEDIATE")
        log.add("BEGIN TRANSACTION", "BEGIN IMMEDIATE: write lock acquired")

        counter = one(conn.execute("SELECT * FROM service_counters WHERE id=?", (counter_id,)))
        if not counter:
            raise TxFailed(f"Counter {counter_id} does not exist")
        if counter["status"] != "open":
            raise TxFailed(f"{counter['name']} is closed")
        ticket, reason = pick_next(waiting_for_counter(conn, counter), counter["priority_streak"])
        if not ticket:
            raise TxFailed("No eligible ticket is waiting for this counter")
        log.add("Select next eligible ticket", f"{ticket['ticket_number']} ({ticket['queue_type']}). {reason}")

        cur = conn.execute("UPDATE queue_tickets SET status='serving', counter_id=?, called_at=? "
                           "WHERE id=? AND status='waiting'", (counter_id, now_s(), ticket["id"]))
        if cur.rowcount != 1:
            raise TxFailed("Ticket was taken by another counter")
        log.add("Update ticket status", f"{ticket['ticket_number']}: waiting -> serving")

        _finish_current(conn, counter, log)
        is_priority = ticket["queue_type"] == "priority" and ticket["priority_enabled"]
        streak = counter["priority_streak"] + 1 if is_priority else 0
        conn.execute("UPDATE service_counters SET current_ticket_id=?, priority_streak=? WHERE id=?",
                     (ticket["id"], streak, counter_id))
        log.add("Update counter assignment", f"{counter['name']} now serving {ticket['ticket_number']}, priority streak {streak}")

        action = "teleported" if fail_at == "history" else "called"
        conn.execute("INSERT INTO queue_history (ticket_id, counter_id, action, note) VALUES (?,?,?,?)",
                     (ticket["id"], counter_id, action, reason[:200]))
        wait_s = int(minutes_since(ticket["issued_at"]) * 60)
        _bump_stats(conn, ticket["category_id"], total_wait_seconds=max(wait_s, 0))
        log.add("Insert queue history", f"action '{action}', waited {wait_s}s")

        conn.execute("COMMIT")
        log.add("COMMIT", "All changes saved to the SQLite file")
        return {"status": "committed", "ticket": ticket["ticket_number"], "ticket_id": ticket["id"],
                "reason": reason, "log": log.steps}
    except (TxFailed, sqlite3.Error) as exc:
        message = f"SQLite {type(exc).__name__}: {exc}" if isinstance(exc, sqlite3.Error) else str(exc)
        log.add("Error", message, ok=False)
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        log.add("ROLLBACK", "Every change made in this transaction was undone", ok=False)
        return {"status": "rolled_back", "error": message, "log": log.steps}


def ticket_action(conn: sqlite3.Connection, ticket_id: int, action: str) -> dict:
    """skip / recall / cancel / complete, each as its own small transaction."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        t = one(conn.execute("SELECT * FROM queue_tickets WHERE id=?", (ticket_id,)))
        if not t:
            raise TxFailed("Ticket not found")
        counter_id = t["counter_id"]
        if action == "skip":
            if t["status"] != "serving":
                raise TxFailed("Only the ticket being served can be skipped (customer did not show up)")
            conn.execute("UPDATE queue_tickets SET status='skipped', completed_at=? WHERE id=?", (now_s(), ticket_id))
            conn.execute("UPDATE service_counters SET current_ticket_id=NULL WHERE current_ticket_id=?", (ticket_id,))
            _bump_stats(conn, t["category_id"], tickets_skipped=1)
            history = "skipped"
        elif action == "recall":
            if t["status"] == "serving":
                conn.execute("UPDATE queue_tickets SET recall_count=recall_count+1 WHERE id=?", (ticket_id,))
                history = "recalled"
            elif t["status"] == "skipped":
                # Back into the queue with its original issue time, so it keeps its place.
                conn.execute("UPDATE queue_tickets SET status='waiting', counter_id=NULL, called_at=NULL, "
                             "completed_at=NULL, recall_count=recall_count+1 WHERE id=?", (ticket_id,))
                conn.execute("UPDATE service_statistics SET tickets_skipped=MAX(tickets_skipped-1,0) "
                             "WHERE service_date=? AND category_id=?", (t["service_date"], t["category_id"]))
                history = "recalled"
            else:
                raise TxFailed("Only a serving or skipped ticket can be recalled")
        elif action == "cancel":
            if t["status"] not in ("waiting", "skipped"):
                raise TxFailed(f"A {t['status']} ticket cannot be cancelled")
            conn.execute("UPDATE queue_tickets SET status='cancelled', completed_at=? WHERE id=?", (now_s(), ticket_id))
            _bump_stats(conn, t["category_id"], tickets_cancelled=1)
            history = "cancelled"
        elif action == "complete":
            if t["status"] != "serving":
                raise TxFailed("Only a serving ticket can be completed")
            counter = one(conn.execute("SELECT * FROM service_counters WHERE id=?", (counter_id,)))
            _finish_current(conn, counter, None)
            conn.execute("UPDATE service_counters SET current_ticket_id=NULL WHERE id=?", (counter_id,))
            history = None
        else:
            raise TxFailed("Unknown action")
        if history:
            conn.execute("INSERT INTO queue_history (ticket_id, counter_id, action) VALUES (?,?,?)",
                         (ticket_id, counter_id, history))
        conn.execute("COMMIT")
        return one(conn.execute("SELECT * FROM queue_tickets WHERE id=?", (ticket_id,)))
    except Exception:
        conn.execute("ROLLBACK")
        raise


def snapshot(counter_id: int) -> dict:
    """Read the stored state with a NEW SQLite connection after the transaction has ended."""
    conn = connect()
    try:
        c = one(conn.execute("SELECT s.name, s.current_ticket_id, s.priority_streak, t.ticket_number "
                             "FROM service_counters s LEFT JOIN queue_tickets t ON t.id=s.current_ticket_id "
                             "WHERE s.id=?", (counter_id,)))
        counts = {r["status"]: r["n"] for r in rows(conn.execute(
            "SELECT status, COUNT(*) n FROM queue_tickets WHERE service_date=? GROUP BY status", (today(),)))}
        return {
            "counter_now_serving": c["ticket_number"] if c else None,
            "counter_priority_streak": c["priority_streak"] if c else None,
            "tickets_waiting": counts.get("waiting", 0),
            "tickets_serving": counts.get("serving", 0),
            "tickets_served": counts.get("served", 0),
            "queue_history_rows": one(conn.execute("SELECT COUNT(*) n FROM queue_history"))["n"],
        }
    finally:
        conn.close()
