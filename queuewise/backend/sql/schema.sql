-- QueueWise: Smart Queue Management System (SQLite 3)
-- Foreign keys are enforced per connection with PRAGMA foreign_keys = ON (see app/db.py).

CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone         TEXT NULL,
  priority_type TEXT NOT NULL DEFAULT 'none'
                CHECK (priority_type IN ('none','senior','pwd','pregnant','emergency')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Priority rules live on each category, so staff can change them without code changes:
--   priority_enabled     whether priority tickets jump ahead in this category
--   priority_ratio       how many priority tickets may be served in a row before a standard one
--   max_wait_minutes     anti-starvation: a standard ticket waiting this long is served next
--   avg_service_minutes  configured service time, used for wait estimates until history exists
CREATE TABLE IF NOT EXISTS service_categories (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  code                TEXT NOT NULL UNIQUE CHECK (length(code) = 1),
  name                TEXT NOT NULL UNIQUE,
  avg_service_minutes REAL NOT NULL DEFAULT 5 CHECK (avg_service_minutes > 0),
  priority_enabled    INTEGER NOT NULL DEFAULT 1 CHECK (priority_enabled IN (0,1)),
  priority_ratio      INTEGER NOT NULL DEFAULT 2 CHECK (priority_ratio BETWEEN 1 AND 10),
  max_wait_minutes    INTEGER NOT NULL DEFAULT 30 CHECK (max_wait_minutes BETWEEN 5 AND 240),
  active              INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);

CREATE TABLE IF NOT EXISTS service_counters (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL UNIQUE,
  category_id       INTEGER NULL REFERENCES service_categories(id),  -- NULL = serves every category
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  staff_name        TEXT NULL,
  current_ticket_id INTEGER NULL REFERENCES queue_tickets(id),
  priority_streak   INTEGER NOT NULL DEFAULT 0 CHECK (priority_streak >= 0)
);

CREATE TABLE IF NOT EXISTS queue_tickets (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number  TEXT NOT NULL,
  service_date   TEXT NOT NULL DEFAULT (date('now','localtime')),
  customer_id    INTEGER NOT NULL REFERENCES customers(id),
  category_id    INTEGER NOT NULL REFERENCES service_categories(id),
  queue_type     TEXT NOT NULL CHECK (queue_type IN ('standard','priority')),
  status         TEXT NOT NULL DEFAULT 'waiting'
                 CHECK (status IN ('waiting','serving','served','skipped','cancelled')),
  counter_id     INTEGER NULL REFERENCES service_counters(id),
  recall_count   INTEGER NOT NULL DEFAULT 0 CHECK (recall_count >= 0),
  issued_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  called_at      TEXT NULL,
  completed_at   TEXT NULL,
  UNIQUE (service_date, ticket_number)
);
CREATE INDEX IF NOT EXISTS idx_tickets_queue ON queue_tickets (status, category_id, queue_type, issued_at);

CREATE TABLE IF NOT EXISTS queue_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  INTEGER NOT NULL REFERENCES queue_tickets(id),
  counter_id INTEGER NULL REFERENCES service_counters(id),
  action     TEXT NOT NULL CHECK (action IN ('issued','called','served','skipped','recalled','cancelled','completed')),
  note       TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_history_ticket ON queue_history (ticket_id);

CREATE TABLE IF NOT EXISTS service_statistics (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  service_date          TEXT NOT NULL,
  category_id           INTEGER NOT NULL REFERENCES service_categories(id),
  tickets_issued        INTEGER NOT NULL DEFAULT 0 CHECK (tickets_issued >= 0),
  tickets_served        INTEGER NOT NULL DEFAULT 0 CHECK (tickets_served >= 0),
  tickets_skipped       INTEGER NOT NULL DEFAULT 0 CHECK (tickets_skipped >= 0),
  tickets_cancelled     INTEGER NOT NULL DEFAULT 0 CHECK (tickets_cancelled >= 0),
  total_wait_seconds    INTEGER NOT NULL DEFAULT 0 CHECK (total_wait_seconds >= 0),
  total_service_seconds INTEGER NOT NULL DEFAULT 0 CHECK (total_service_seconds >= 0),
  UNIQUE (service_date, category_id)
);

-- Staff accounts for the counter screens (ticket kiosks need no login).
CREATE TABLE IF NOT EXISTS staff_users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff','admin')),
  password_hash TEXT NOT NULL
);
