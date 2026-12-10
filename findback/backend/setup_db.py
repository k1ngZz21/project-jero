"""Create the FindBack MySQL databases, a least-privilege app account, the schema and demo data.

Usage (run once, from findback/backend):
    set MYSQL_ADMIN_USER=root
    set MYSQL_ADMIN_PASSWORD=...        (only used here, never stored by FindBack)
    python setup_db.py

Creates databases `findback` and `findback_test`, user 'findback_app'@'localhost' with rights
on those two databases only, and writes the app password into .env (git-ignored).
Re-running is safe: existing tables and data are kept. Other databases are never touched.

    python setup_db.py --use-env-account   build with the MySQL account already in .env (must be able to CREATE DATABASE)
    python setup_db.py --reset-test    drops and rebuilds only the findback_test tables (used by pytest;
                                        runs as findback_app, so no admin password is needed)
"""
import os
import secrets
import sys
from datetime import date, timedelta
from pathlib import Path

import bcrypt
import pymysql
from dotenv import dotenv_values

HERE = Path(__file__).resolve().parent
ENV_FILE = HERE / ".env"
SCHEMA = (HERE / "sql" / "schema.sql").read_text(encoding="utf-8")
TABLES_DROP_ORDER = ["item_recovery_logs", "item_claims", "found_items", "lost_items", "item_categories", "users"]


def _statements(sql: str) -> list[str]:
    lines = [ln for ln in sql.splitlines() if not ln.strip().startswith("--")]
    return [s.strip() for s in "\n".join(lines).split(";") if s.strip()]


def _hash(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt(rounds=12)).decode()


def ensure_env() -> dict:
    env = dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}
    if env.get("FINDBACK_MYSQL_PASSWORD") and env.get("FINDBACK_JWT_SECRET"):
        return env
    env = {
        "FINDBACK_MYSQL_HOST": "127.0.0.1",
        "FINDBACK_MYSQL_PORT": "3306",
        "FINDBACK_MYSQL_USER": "findback_app",
        "FINDBACK_MYSQL_PASSWORD": secrets.token_urlsafe(18),
        "FINDBACK_MYSQL_DATABASE": "findback",
        "FINDBACK_JWT_SECRET": secrets.token_urlsafe(48),
        "FINDBACK_FRONTEND_ORIGIN": "http://localhost:3000",
    }
    ENV_FILE.write_text("".join(f"{k}={v}\n" for k, v in env.items()), encoding="utf-8")
    print(f"Wrote {ENV_FILE.name} with a new app password and JWT secret")
    return env


def admin_connect(env: dict):
    user = os.getenv("MYSQL_ADMIN_USER")
    password = os.getenv("MYSQL_ADMIN_PASSWORD")
    if not user:
        sys.exit("Set MYSQL_ADMIN_USER and MYSQL_ADMIN_PASSWORD (an account that can create databases and users).")
    return pymysql.connect(host=env["FINDBACK_MYSQL_HOST"], port=int(env["FINDBACK_MYSQL_PORT"]),
                           user=user, password=password or "", autocommit=True)


def provision(env: dict) -> None:
    conn = admin_connect(env)
    app_user, app_pw = env["FINDBACK_MYSQL_USER"], env["FINDBACK_MYSQL_PASSWORD"]
    with conn.cursor() as cur:
        for name in ("findback", "findback_test"):
            cur.execute(f"CREATE DATABASE IF NOT EXISTS `{name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci")
        cur.execute("CREATE USER IF NOT EXISTS %s@'localhost' IDENTIFIED BY %s", (app_user, app_pw))
        cur.execute("ALTER USER %s@'localhost' IDENTIFIED BY %s", (app_user, app_pw))
        for name in ("findback", "findback_test"):
            # Data rights only on its own two databases: no DROP, no GRANT, no access to other schemas.
            cur.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES "
                        f"ON `{name}`.* TO %s@'localhost'", (app_user,))
        # The test database may be dropped and rebuilt by pytest, using the app account.
        cur.execute("GRANT DROP ON `findback_test`.* TO %s@'localhost'", (app_user,))
        cur.execute("FLUSH PRIVILEGES")
    conn.close()
    print(f"Databases findback, findback_test and user {app_user}@localhost are ready")


def app_connect(env: dict):
    return pymysql.connect(host=env["FINDBACK_MYSQL_HOST"], port=int(env["FINDBACK_MYSQL_PORT"]),
                           user=env["FINDBACK_MYSQL_USER"], password=env["FINDBACK_MYSQL_PASSWORD"], autocommit=True)


def build(env: dict, database: str, reset: bool = False, seed: bool = True, as_app: bool = False) -> None:
    conn = app_connect(env) if as_app else admin_connect(env)
    conn.select_db(database)
    with conn.cursor() as cur:
        if reset:
            cur.execute("SET FOREIGN_KEY_CHECKS=0")
            for t in TABLES_DROP_ORDER:
                cur.execute(f"DROP TABLE IF EXISTS `{t}`")
            cur.execute("SET FOREIGN_KEY_CHECKS=1")
        for stmt in _statements(SCHEMA):
            cur.execute(stmt)
        cur.execute("SELECT COUNT(*) FROM users")
        if seed and cur.fetchone()[0] == 0:
            seed_data(cur)
            print(f"{database}: demo data inserted")
        else:
            print(f"{database}: schema ready, existing data kept")
    conn.close()


def seed_data(cur) -> None:
    today = date.today()
    d = lambda n: today - timedelta(days=n)  # noqa: E731
    users = [
        ("FindBack Admin", "admin@findback.local", "09170000000", _hash("Admin@123"), "admin"),
        ("Maria Santos", "maria@findback.local", "09171111111", _hash("User@1234"), "user"),
        ("Juan Dela Cruz", "juan@findback.local", "09172222222", _hash("User@1234"), "user"),
        ("Ana Reyes", "ana@findback.local", "09173333333", _hash("User@1234"), "user"),
    ]
    cur.executemany("INSERT INTO users (full_name, email, phone, password_hash, role) VALUES (%s,%s,%s,%s,%s)", users)
    cats = [("Electronics", "Phones, laptops, chargers, earphones"), ("Wallets & Bags", "Wallets, purses, backpacks"),
            ("IDs & Documents", "IDs, cards, papers"), ("Keys", "House, car, locker keys"),
            ("Clothing", "Jackets, caps, uniforms"), ("Jewelry & Accessories", "Watches, rings, glasses"),
            ("Books & School Supplies", "Books, notebooks, calculators"), ("Others", "Anything else")]
    cur.executemany("INSERT INTO item_categories (name, description) VALUES (%s,%s)", cats)
    # users: 1 admin, 2 maria, 3 juan, 4 ana. categories: 1 electronics, 2 wallets, 3 ids, 4 keys, 5 clothing, 6 jewelry, 7 books
    lost = [
        (2, 1, "Black Samsung phone", "Samsung Galaxy A54 black with cracked screen protector and blue case", "black", "Engineering Building 2nd floor", d(3)),
        (3, 2, "Brown leather wallet", "Brown leather bifold wallet with school ID and some cash", "brown", "Cafeteria main hall", d(5)),
        (4, 4, "Car keys with red tag", "Toyota car key with red keychain tag and two small keys", "red", "Parking lot B", d(2)),
        (2, 7, "Scientific calculator", "Casio fx-991ES calculator with name sticker on back", "gray", "Library 3rd floor reading area", d(10)),
    ]
    cur.executemany("INSERT INTO lost_items (user_id, category_id, title, description, color, location, date_lost) "
                    "VALUES (%s,%s,%s,%s,%s,%s,%s)", lost)
    found = [
        (3, 1, "Black phone with blue case", "Black Samsung phone in a blue case, screen protector cracked", "black", "Engineering Building hallway", d(2), "Wallpaper shows a cat photo", "Security office shelf A"),
        (4, 2, "Leather wallet", "Brown leather wallet found under a table", "brown", "Cafeteria", d(4), "Contains a library card", "Security office drawer 2"),
        (2, 6, "Silver wrist watch", "Silver analog watch with metal strap", "silver", "Gym locker room", d(1), "Engraving on the back", "Security office safe"),
        (1, 4, "Key ring with red tag", "Car key with red tag", "red", "Parking lot B entrance", d(1), "Toyota logo on key", "Security office hook 4"),
        (3, 5, "Blue hoodie", "Blue hoodie size M with university logo", "blue", "Auditorium", d(6), "Name written on inner label", "Lost and found bin"),
    ]
    cur.executemany("INSERT INTO found_items (user_id, category_id, title, description, color, location, date_found, "
                    "hidden_details, storage_location) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)", found)
    # Pending claims: Maria claims the phone (found #1, lost #1); Juan claims the wallet (found #2, lost #2).
    cur.execute("INSERT INTO item_claims (found_item_id, lost_item_id, claimant_id, verification_details) VALUES "
                "(1,1,2,'My wallpaper is a photo of my cat. Blue case, cracked protector.'),"
                "(2,2,3,'There is a library card with my name inside the wallet.')")
    cur.execute("UPDATE found_items SET status='claim_pending' WHERE id IN (1,2)")
    cur.execute("INSERT INTO item_recovery_logs (found_item_id, claim_id, action, performed_by) VALUES "
                "(1,1,'claim_submitted',2),(2,2,'claim_submitted',3)")


if __name__ == "__main__":
    env = ensure_env()
    if "--reset-test" in sys.argv:
        build(env, "findback_test", reset=True, as_app=True)  # needs no admin password
    elif "--use-env-account" in sys.argv:
        # The account in .env can create databases itself (e.g. root): no separate findback_app user.
        conn = app_connect(env)
        with conn.cursor() as cur:
            for name in ("findback", "findback_test"):
                cur.execute(f"CREATE DATABASE IF NOT EXISTS `{name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci")
        conn.close()
        build(env, "findback", as_app=True)
        build(env, "findback_test", seed=False, as_app=True)
    else:
        provision(env)
        build(env, "findback")
        build(env, "findback_test", seed=False)
