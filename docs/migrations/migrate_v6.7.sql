-- ════════════════════════════════════════════════════════════════════
-- Gorilla MM — v6.6 → v6.7 migration
-- ════════════════════════════════════════════════════════════════════
-- Run from your Ubuntu MySQL shell:
--   USE your_database_name;
--   SOURCE /path/to/migrate_v6.7.sql;
-- Or:
--   mysql -u USER -p DBNAME < migrate_v6.7.sql
--
-- v6.7 adds an `is_arbiter` flag to users so the new resolve_dispute
-- action in deals.php can perform proper authorization. Without this
-- column, the action will fail closed (no one will pass the check).
--
-- Idempotent: safe to re-run.

-- The classic "ADD COLUMN IF NOT EXISTS" trick that works on every
-- MySQL 5.7+ install: try the ALTER and swallow the duplicate-column
-- error via a stored prep that branches on information_schema.
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'users'
       AND column_name = 'is_arbiter'
);

SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE users ADD COLUMN is_arbiter TINYINT(1) NOT NULL DEFAULT 0 AFTER verified',
    'SELECT 1'
);

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Verify:
--   DESCRIBE users;
--   SELECT id, username, is_arbiter FROM users WHERE is_arbiter = 1;
