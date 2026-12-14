-- ════════════════════════════════════════════════════════════════════
-- Gorilla MM — v6.8 → v6.9 migration
-- ════════════════════════════════════════════════════════════════════
-- v6.9 changes:
--   • Adds the `notifications` table — an in-app inbox replacing most
--     of the Telegram bot pings (chat messages, deal status changes,
--     evidence updates etc.). Telegram is still fired for one event:
--     "deal commenced" (status → funded).
--   • Adds `users.emergency_telegram` — a freely-typed Telegram @handle
--     a user can set as an emergency contact. When a deal commences,
--     the bot fires a message that includes this handle so the
--     counterparty has a fallback channel if something goes sideways.
--
-- Idempotent. Safe to re-run.

-- ── notifications table ─────────────────────────────────────────────
-- One row per pending or historical notification. We INDEX (user_id,
-- read_at) so the unread-count query for the dropdown bell is a single
-- range scan; the (user_id, created_at) covering index handles the
-- list query. We don't enforce a row-level UNIQUE because the same
-- event can fire twice (e.g. tx_verified retries) and we want the
-- UI to show that.
--
-- `kind` is a small enum-ish field used to drive the icon shown in the
-- dropdown. `link` is a relative URL (e.g. "deal.html?id=d_abc123"
-- or "chat.html?d=d_abc123"); clicking the row navigates the user
-- there. NULL link = informational, non-clickable.
CREATE TABLE IF NOT EXISTS notifications (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED NOT NULL,
    kind        VARCHAR(24)  NOT NULL,
    title       VARCHAR(160) NOT NULL,
    body        VARCHAR(500) NULL,
    link        VARCHAR(255) NULL,
    read_at     DATETIME     NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_notif_unread (user_id, read_at),
    INDEX idx_notif_recent (user_id, created_at DESC),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── users.emergency_telegram ────────────────────────────────────────
-- Free-text Telegram handle (with or without leading @). Validation
-- happens in PHP — we accept "yourname", "@yourname", or even a t.me
-- URL, and normalise to "@yourname" before storing.
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name   = 'users'
       AND column_name  = 'emergency_telegram'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE users ADD COLUMN emergency_telegram VARCHAR(64) NULL AFTER telegram_username',
    'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Verify:
--   DESCRIBE users;
--   DESCRIBE notifications;
--   SELECT id, kind, title, link FROM notifications ORDER BY created_at DESC LIMIT 5;
