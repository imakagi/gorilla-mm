-- ════════════════════════════════════════════════════════════════════
-- Gorilla MM — v6.1 → v6.2 migration
-- ════════════════════════════════════════════════════════════════════
-- Run from your Ubuntu MySQL shell:
--   USE your_database_name;
--   SOURCE /path/to/migrate_v6.2.sql;
-- Or pipe directly:
--   mysql -u USER -p DBNAME < migrate_v6.2.sql
--
-- All statements are idempotent — safe to re-run.

-- 1) Listing metadata (one row per deal)
CREATE TABLE IF NOT EXISTS deal_listing_meta (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id         INT UNSIGNED NOT NULL UNIQUE,
    title           VARCHAR(120) NULL,
    category        VARCHAR(40)  NULL,
    condition_text  VARCHAR(40)  NULL,
    delivery_method VARCHAR(40)  NULL,
    delivery_eta_days INT UNSIGNED NULL,
    extra_json      MEDIUMTEXT   NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2) Listing photos (multiple per deal, base64 in DB)
CREATE TABLE IF NOT EXISTS deal_listing_images (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id     INT UNSIGNED NOT NULL,
    position    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    mime_type   VARCHAR(40)  NOT NULL DEFAULT 'image/jpeg',
    image_data  MEDIUMTEXT   NOT NULL,
    caption     VARCHAR(200) NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_deal_pos (deal_id, position),
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3) Cryptographic seeds (commit/reveal)
CREATE TABLE IF NOT EXISTS deal_seeds (
    deal_id                INT UNSIGNED NOT NULL PRIMARY KEY,
    server_seed            CHAR(64)     NOT NULL,
    server_seed_hash       CHAR(64)     NOT NULL,
    client_seed_initiator  CHAR(64)     NULL,
    client_seed_counter    CHAR(64)     NULL,
    terms_hash             CHAR(64)     NULL,
    combined_fingerprint   CHAR(64)     NULL,
    is_revealed            TINYINT(1)   NOT NULL DEFAULT 0,
    revealed_at            DATETIME     NULL,
    created_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Verify the migration ran:
--   SHOW TABLES LIKE 'deal_listing_%';
--   SHOW TABLES LIKE 'deal_seeds';
--   DESCRIBE deal_listing_meta;
--   DESCRIBE deal_seeds;
