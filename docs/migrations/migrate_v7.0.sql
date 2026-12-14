-- ════════════════════════════════════════════════════════════════════
-- Gorilla MM — v6.9 → v7.0 migration
-- ════════════════════════════════════════════════════════════════════
-- v7.0 adds the Open Market feature:
--
--   • market_listings — sellers post public deal listings
--   • market_requests — buyers request a listing (many-to-one)
--
-- Flow:
--   1. Seller posts → market_listings row (status='open')
--   2. Any buyer requests → market_requests row (status='pending')
--   3. Seller accepts one → deal row created, listing→'closed',
--      all other requests→'declined'
--   4. If seller cancels with auto_repost=1 → fresh listing clone
--      posted automatically with a new public_id
--
-- Notifications added for all market events (kind prefix: 'market_'):
--   market_request   — seller: someone wants your listing
--   market_accepted  — buyer: seller accepted your request
--   market_declined  — buyer: seller accepted someone else
--
-- Idempotent — safe to re-run on any existing v6.x install.
-- Run from MySQL shell:
--   USE gorilla_mm;
--   SOURCE /path/to/migrate_v7.0.sql;
-- Or:
--   mysql -u USER -p gorilla_mm < migrate_v7.0.sql
-- ════════════════════════════════════════════════════════════════════

-- ── market_listings ──────────────────────────────────────────────────
-- One row per posted listing. Indexed for fast open-market list queries
-- (status + created_at) and fast seller lookups (seller_id + status).
--
-- Columns:
--   public_id       — URL-safe random slug (format: mk + 8 chars)
--   seller_id       — FK to users.id
--   chain           — e.g. 'TON', 'ETH', 'BTC'
--   asset_symbol    — e.g. 'GRAM', 'USDT', 'ETH'  (was 'TON' pre-rebrand)
--   amount          — price as VARCHAR (preserves exact decimal string)
--   description     — seller's freetext, max 400 chars
--   title           — optional short heading, max 120 chars
--   category        — 'digital' | 'physical' | 'services' | 'crypto' | 'other'
--   condition_val   — 'new' | 'like new' | 'used' | 'digital'
--   delivery_method — 'instant' | 'shipping' | 'pickup' | 'other'
--   delivery_eta    — estimated delivery days (NULL = unspecified)
--   images_json     — JSON array of {data_url, caption?}, up to 8 images
--   status          — 'open' | 'closed' | 'cancelled'
--   auto_repost     — 1 = clone and repost when seller cancels
--   request_count   — denormalised count, incremented on each request
CREATE TABLE IF NOT EXISTS market_listings (
    id              INT UNSIGNED     NOT NULL AUTO_INCREMENT PRIMARY KEY,
    public_id       VARCHAR(32)      NOT NULL UNIQUE,
    seller_id       INT UNSIGNED     NOT NULL,
    chain           VARCHAR(64)      NOT NULL,
    asset_symbol    VARCHAR(20)      NOT NULL DEFAULT 'GRAM',
    amount          VARCHAR(64)      NOT NULL,
    description     TEXT             NOT NULL,
    title           VARCHAR(120)     NULL,
    category        VARCHAR(40)      NULL,
    condition_val   VARCHAR(40)      NULL,
    delivery_method VARCHAR(40)      NULL,
    delivery_eta    SMALLINT UNSIGNED NULL,
    images_json     MEDIUMTEXT       NULL,
    status          VARCHAR(20)      NOT NULL DEFAULT 'open',
    auto_repost     TINYINT(1)       NOT NULL DEFAULT 0,
    request_count   INT UNSIGNED     NOT NULL DEFAULT 0,
    created_at      DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ml_open     (status, created_at DESC),
    INDEX idx_ml_seller   (seller_id, status),
    INDEX idx_ml_category (category, status),
    INDEX idx_ml_chain    (chain, status),
    FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── market_requests ──────────────────────────────────────────────────
-- One row per buyer request per listing.
-- A buyer can have at most one pending request per listing (enforced in
-- PHP; the unique index covers the accepted/completed states too via
-- the per-buyer query). The deal_id is filled when a request is accepted.
--
-- status lifecycle:
--   pending   → accepted  (seller accepted this buyer)
--   pending   → declined  (seller accepted someone else, or seller cancelled)
--   pending   → cancelled (buyer withdrew the request)
CREATE TABLE IF NOT EXISTS market_requests (
    id          INT UNSIGNED     NOT NULL AUTO_INCREMENT PRIMARY KEY,
    public_id   VARCHAR(32)      NOT NULL UNIQUE,
    listing_id  INT UNSIGNED     NOT NULL,
    buyer_id    INT UNSIGNED     NOT NULL,
    message     VARCHAR(300)     NULL,
    status      VARCHAR(20)      NOT NULL DEFAULT 'pending',
    deal_id     VARCHAR(64)      NULL,
    created_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_mr_listing  (listing_id, status),
    INDEX idx_mr_buyer    (buyer_id, status),
    INDEX idx_mr_pending  (listing_id, buyer_id, status),
    FOREIGN KEY (listing_id) REFERENCES market_listings(id) ON DELETE CASCADE,
    FOREIGN KEY (buyer_id)   REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Add market notification kinds to the notifications table ─────────
-- The notifications table was added in v6.9 and already exists. No
-- schema change is needed — `kind` is VARCHAR(24) which comfortably
-- fits 'market_request', 'market_accepted', 'market_declined'.
-- We verify the column exists and has room just for safety.
SELECT
    IF(
        (SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.columns
          WHERE table_schema = DATABASE()
            AND table_name   = 'notifications'
            AND column_name  = 'kind') >= 24,
        'notifications.kind is large enough — no change needed',
        'WARNING: notifications.kind column may be too narrow — check manually'
    ) AS migration_check;

-- ── Verify ───────────────────────────────────────────────────────────
--   SHOW CREATE TABLE market_listings;
--   SHOW CREATE TABLE market_requests;
--   SELECT COUNT(*) FROM market_listings;
--   SELECT COUNT(*) FROM market_requests;

-- End of v7.0 migration ─────────────────────────────────────────────
