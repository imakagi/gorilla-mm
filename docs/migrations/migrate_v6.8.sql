-- ════════════════════════════════════════════════════════════════════
-- Gorilla MM — v6.7 → v6.8 migration
-- ════════════════════════════════════════════════════════════════════
-- v6.8 is the "one chain, one contract" refactor:
--   • Application is now TON-only. The single escrow contract address
--     is read from GORILLA_TON_CONTRACT_ADDRESS at runtime, so no
--     schema change is needed for that — deals.seller_address simply
--     gets the contract address written into it at create time, and
--     all existing rows on older chains stay queryable.
--   • Telegram OAuth becomes a first-class sign-in path. Users get
--     two new columns on the `users` table — telegram_id (the immutable
--     numeric identity) and telegram_username (a denormalised cache of
--     their current handle, refreshed on every login).
--
-- Run from your MySQL shell:
--   USE your_database_name;
--   SOURCE /path/to/migrate_v6.8.sql;
-- Or:
--   mysql -u USER -p DBNAME < migrate_v6.8.sql
--
-- Idempotent: safe to re-run. Each ADD COLUMN is guarded individually
-- against information_schema so partial migrations recover cleanly.

-- ── users.telegram_id ────────────────────────────────────────────────
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name   = 'users'
       AND column_name  = 'telegram_id'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE users ADD COLUMN telegram_id BIGINT UNSIGNED NULL UNIQUE AFTER is_arbiter',
    'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── users.telegram_username ──────────────────────────────────────────
-- Denormalised cache of the @handle so the UI can render "Linked: @foo"
-- without a Telegram API round-trip. NOT unique — handles change over
-- time and TG itself doesn't guarantee uniqueness across history.
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name   = 'users'
       AND column_name  = 'telegram_username'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE users ADD COLUMN telegram_username VARCHAR(64) NULL AFTER telegram_id',
    'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── Convenience index ────────────────────────────────────────────────
-- The UNIQUE on telegram_id already produces an index, but if the column
-- was somehow added without the constraint we add one explicitly.
SET @idx_exists := (
    SELECT COUNT(*) FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name   = 'users'
       AND index_name   = 'idx_users_telegram_id'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE users ADD INDEX idx_users_telegram_id (telegram_id)',
    'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Verify:
--   DESCRIBE users;
--   SELECT id, username, telegram_id, telegram_username FROM users WHERE telegram_id IS NOT NULL;
