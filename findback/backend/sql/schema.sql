-- FindBack: Lost and Found Management System (MySQL 8, InnoDB for transactions)
-- Applied by setup_db.py. Safe to re-run: every table uses IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name     VARCHAR(120) NOT NULL,
  email         VARCHAR(190) NOT NULL UNIQUE,
  phone         VARCHAR(30)  NULL,
  password_hash VARCHAR(100) NOT NULL,
  role          ENUM('user','admin') NOT NULL DEFAULT 'user',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS item_categories (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(60) NOT NULL UNIQUE,
  description VARCHAR(255) NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS lost_items (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  title       VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  color       VARCHAR(40)  NULL,
  location    VARCHAR(160) NOT NULL,
  date_lost   DATE NOT NULL,
  photo_path  VARCHAR(255) NULL,
  status      ENUM('open','recovered','closed') NOT NULL DEFAULT 'open',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_lost_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_lost_cat  FOREIGN KEY (category_id) REFERENCES item_categories(id),
  INDEX idx_lost_status (status),
  INDEX idx_lost_cat (category_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS found_items (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          INT UNSIGNED NOT NULL,
  category_id      INT UNSIGNED NOT NULL,
  title            VARCHAR(120) NOT NULL,
  description      TEXT NOT NULL,
  color            VARCHAR(40)  NULL,
  location         VARCHAR(160) NOT NULL,
  date_found       DATE NOT NULL,
  photo_path       VARCHAR(255) NULL,
  -- Private detail only the finder and admins see. Claimants must describe it to prove ownership.
  hidden_details   VARCHAR(255) NULL,
  storage_location VARCHAR(120) NULL,
  status           ENUM('available','claim_pending','claimed','returned') NOT NULL DEFAULT 'available',
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_found_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_found_cat  FOREIGN KEY (category_id) REFERENCES item_categories(id),
  INDEX idx_found_status (status),
  INDEX idx_found_cat (category_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS item_claims (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  found_item_id        INT UNSIGNED NOT NULL,
  lost_item_id         INT UNSIGNED NULL,
  claimant_id          INT UNSIGNED NOT NULL,
  verification_details TEXT NOT NULL,
  status               ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  reviewed_by          INT UNSIGNED NULL,
  reviewed_at          DATETIME NULL,
  review_note          VARCHAR(255) NULL,
  created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_claim_found    FOREIGN KEY (found_item_id) REFERENCES found_items(id),
  CONSTRAINT fk_claim_lost     FOREIGN KEY (lost_item_id) REFERENCES lost_items(id),
  CONSTRAINT fk_claim_user     FOREIGN KEY (claimant_id) REFERENCES users(id),
  CONSTRAINT fk_claim_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id),
  INDEX idx_claim_status (status),
  INDEX idx_claim_found (found_item_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS item_recovery_logs (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  found_item_id INT UNSIGNED NOT NULL,
  claim_id      INT UNSIGNED NULL,
  action        VARCHAR(40) NOT NULL,
  performed_by  INT UNSIGNED NOT NULL,
  notes         VARCHAR(255) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_log_found FOREIGN KEY (found_item_id) REFERENCES found_items(id),
  CONSTRAINT fk_log_claim FOREIGN KEY (claim_id) REFERENCES item_claims(id),
  CONSTRAINT fk_log_user  FOREIGN KEY (performed_by) REFERENCES users(id),
  INDEX idx_log_found (found_item_id)
) ENGINE=InnoDB;
