-- ReliefNet — MySQL 8.0 schema (Central Command)
-- Runs only inside a freshly created `reliefnet` (or `reliefnet_test`) database.
-- Contains no DROP / TRUNCATE statements.

CREATE TABLE warehouses (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(100) NOT NULL,
  region      VARCHAR(60)  NOT NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_warehouses_code UNIQUE (code)
) ENGINE=InnoDB;

CREATE TABLE relief_items (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku         VARCHAR(20)  NOT NULL,
  name        VARCHAR(100) NOT NULL,
  category    ENUM('food','water','hygiene','medical','shelter') NOT NULL,
  unit        VARCHAR(20)  NOT NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_relief_items_sku UNIQUE (sku)
) ENGINE=InnoDB;

-- One row per (warehouse, item). Quantity can never go negative:
-- this CHECK constraint is what makes the "over-transfer" failure demo fail
-- inside the database itself.
CREATE TABLE inventory (
  warehouse_id INT UNSIGNED NOT NULL,
  item_id      INT UNSIGNED NOT NULL,
  quantity     INT          NOT NULL,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (warehouse_id, item_id),
  CONSTRAINT fk_inventory_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_inventory_item      FOREIGN KEY (item_id)      REFERENCES relief_items(id) ON DELETE RESTRICT,
  CONSTRAINT chk_inventory_quantity_non_negative CHECK (quantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE stock_transfers (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  from_warehouse_id  INT UNSIGNED NOT NULL,
  to_warehouse_id    INT UNSIGNED NOT NULL,
  item_id            INT UNSIGNED NOT NULL,
  quantity           INT          NOT NULL,
  note               VARCHAR(255) NULL,
  created_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_transfer_from FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_transfer_to   FOREIGN KEY (to_warehouse_id)   REFERENCES warehouses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_transfer_item FOREIGN KEY (item_id)           REFERENCES relief_items(id) ON DELETE RESTRICT,
  CONSTRAINT chk_transfer_quantity_positive CHECK (quantity > 0)
) ENGINE=InnoDB;

-- Audit trail. Written OUTSIDE the business transaction (after COMMIT/ROLLBACK),
-- so failed and rolled-back attempts are still recorded.
CREATE TABLE audit_log (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tx_id       CHAR(36)     NULL,
  event       VARCHAR(40)  NOT NULL,
  outcome     ENUM('ok','error','committed','rolled_back','expired') NOT NULL,
  detail      JSON         NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_audit_tx (tx_id),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB;
