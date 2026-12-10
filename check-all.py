"""Checks that all six services answer on their exam ports, and that each API only trusts its own frontend.

Run after start-all.bat:   .venv\\Scripts\\python check-all.py
Read-only: it calls health endpoints and loads pages; it changes no data.
"""
import re
import sys

import httpx

SYSTEMS = [
    ("FindBack", 3000, 8001, "MySQL"),
    ("RescueLink", 3001, 8002, "MongoDB"),
    ("QueueWise", 3002, 8003, "SQLite"),
]
ok = True


def report(passed: bool, text: str) -> None:
    global ok
    ok &= passed
    print(("  PASS  " if passed else "  FAIL  ") + text)


for name, web, api, dbname in SYSTEMS:
    print(f"{name}")
    try:
        page = httpx.get(f"http://localhost:{web}/", timeout=5).text
        title = re.search(r"<title>(.*?)</title>", page)
        report(bool(title) and name in title.group(1), f"frontend http://localhost:{web} serves '{title.group(1) if title else '?'}'")
    except httpx.HTTPError as exc:
        report(False, f"frontend http://localhost:{web} not reachable ({type(exc).__name__})")
    try:
        own = httpx.get(f"http://127.0.0.1:{api}/api/health", headers={"Origin": f"http://localhost:{web}"}, timeout=5)
        health = own.json()
        report(own.status_code == 200 and health.get("database") == dbname,
               f"API http://localhost:{api} healthy, database {health.get('database')} {health.get('version', '')}"
               + (f"  <- {health.get('error')}. {health.get('hint') or ''}" if health.get("status") != "ok" else ""))
        report(own.headers.get("access-control-allow-origin") == f"http://localhost:{web}", "CORS allows its own frontend")
        others = [w for _, w, _, _ in SYSTEMS if w != web]
        foreign = [httpx.get(f"http://127.0.0.1:{api}/api/health", headers={"Origin": f"http://localhost:{w}"}, timeout=5)
                   .headers.get("access-control-allow-origin") for w in others]
        report(not any(foreign), "CORS refuses the other two frontends")
        report(httpx.get(f"http://127.0.0.1:{api}/docs", timeout=5).status_code == 200, "API documentation at /docs")
    except httpx.HTTPError as exc:
        report(False, f"API http://localhost:{api} not reachable ({type(exc).__name__})")

print("\nALL SIX SERVICES OK" if ok else "\nSOME CHECKS FAILED")
sys.exit(0 if ok else 1)
