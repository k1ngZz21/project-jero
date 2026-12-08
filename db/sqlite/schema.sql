-- ReliefNet — SQLite schema (Evacuation Center Kiosk)
-- Applied only to a brand-new database file. Contains no DROP statements.
-- Note: foreign key enforcement is enabled per connection with PRAGMA foreign_keys = ON.

CREATE TABLE families (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  family_code  TEXT    NOT NULL UNIQUE,
  head_name    TEXT    NOT NULL CHECK (length(trim(head_name)) > 0),
  members      INTEGER NOT NULL CHECK (members BETWEEN 1 AND 30),
  barangay     TEXT    NOT NULL,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Relief packs currently held at this evacuation center.
CREATE TABLE pack_stock (
  pack_type   TEXT    PRIMARY KEY CHECK (pack_type IN ('food', 'water', 'hygiene', 'medical')),
  label       TEXT    NOT NULL,
  quantity    INTEGER NOT NULL CHECK (quantity >= 0),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One family may receive each pack type at most once per day.
-- This UNIQUE constraint powers the duplicate-distribution failure demo.
CREATE TABLE distributions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id  INTEGER NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  pack_type  TEXT    NOT NULL REFERENCES pack_stock(pack_type) ON DELETE RESTRICT,
  quantity   INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  day        TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  issued_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT uq_distribution_family_pack_day UNIQUE (family_id, pack_type, day)
);

-- Audit trail, written after COMMIT/ROLLBACK so rolled-back attempts are kept.
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id       TEXT    NULL,
  event       TEXT    NOT NULL,
  outcome     TEXT    NOT NULL CHECK (outcome IN ('ok', 'error', 'committed', 'rolled_back', 'expired')),
  detail      TEXT    NULL,           -- JSON text
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_distributions_day ON distributions(day);
CREATE INDEX idx_audit_tx ON audit_log(tx_id);
