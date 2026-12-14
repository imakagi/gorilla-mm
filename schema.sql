-- Gorilla MM — Master Schema (v7.0, authoritative)
-- MySQL 5.7+ / MariaDB 10.3+
--
-- This file is the single source of truth for a fresh install.
-- Every table, column, and index from all migration files (v6.2
-- through v7.0) is consolidated here so running this file once
-- produces a fully working database — no migration files needed.
--
-- Safe to re-run: every CREATE TABLE uses IF NOT EXISTS.
-- Idempotent column additions are handled inline in each table.
--
-- Run with:
--   mysql -u USER -p gorilla_mm < schema.sql
-- Or from MySQL shell:
--   USE gorilla_mm; SOURCE /path/to/schema.sql;

-- Columns added across migrations (all included here):
--   is_arbiter         — v6.7: arbiter authorization flag
--   telegram_id        — v6.8: Telegram numeric user ID (immutable)
--   telegram_username  — v6.8: cached @handle, refreshed on login
--   emergency_telegram — v6.9: fallback contact handle
CREATE TABLE IF NOT EXISTS users (
    id                 INT UNSIGNED  AUTO_INCREMENT PRIMARY KEY,
    email              VARCHAR(255)  NOT NULL UNIQUE,
    username           VARCHAR(32)   NULL UNIQUE,
    avatar             MEDIUMTEXT    NULL,
    verified           TINYINT(1)    NOT NULL DEFAULT 0,
    is_arbiter         TINYINT(1)    NOT NULL DEFAULT 0,
    telegram_id        BIGINT UNSIGNED NULL UNIQUE,
    telegram_username  VARCHAR(64)   NULL,
    emergency_telegram VARCHAR(64)   NULL,
    password_hash      VARCHAR(255)  NOT NULL,
    created_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login         DATETIME      NULL,
    two_fa_secret      VARCHAR(64)   NULL,
    two_fa_enabled     TINYINT(1)    NOT NULL DEFAULT 0,
    INDEX idx_users_telegram_id (telegram_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
    id         VARCHAR(128) PRIMARY KEY,
    user_id    INT UNSIGNED NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME     NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS handles (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id    INT UNSIGNED NOT NULL,
    platform   ENUM('telegram','instagram','tiktok','snapchat','discord') NOT NULL DEFAULT 'telegram',
    username   VARCHAR(128) NOT NULL,
    type       ENUM('channel','group','bot','user','profile','account','server') NOT NULL DEFAULT 'channel',
    label      VARCHAR(255) NULL,
    added_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sort_order INT          NOT NULL DEFAULT 0,
    UNIQUE KEY uniq_user_handle (user_id, platform, username),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS telegram_settings (
    user_id        INT UNSIGNED PRIMARY KEY,
    bot_token      VARCHAR(255) NULL,
    chat_id        VARCHAR(64)  NULL,
    enabled        TINYINT(1)   NOT NULL DEFAULT 0,
    notify_login   TINYINT(1)   NOT NULL DEFAULT 1,
    notify_handle  TINYINT(1)   NOT NULL DEFAULT 1,
    notify_chat    TINYINT(1)   NOT NULL DEFAULT 0,
    updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_keys (
    user_id     INT UNSIGNED PRIMARY KEY,
    nickname    VARCHAR(64)  NOT NULL,
    public_key  TEXT         NOT NULL,
    signing_key TEXT         NOT NULL,
    fingerprint VARCHAR(64)  NOT NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_fingerprint (fingerprint)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_rooms (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name       VARCHAR(64)  NOT NULL UNIQUE,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO chat_rooms (id, name) VALUES (1, 'lobby');

CREATE TABLE IF NOT EXISTS chat_messages (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    room_id         INT UNSIGNED NOT NULL,
    deal_id         INT UNSIGNED NULL,
    sender_id       INT UNSIGNED NOT NULL,
    sender_nickname VARCHAR(64)  NOT NULL,
    sender_fpr      VARCHAR(64)  NOT NULL,
    recipient_id    INT UNSIGNED NOT NULL,
    msg_group       VARCHAR(64)  NOT NULL,
    kind            ENUM('text','image') NOT NULL DEFAULT 'text',
    ciphertext      MEDIUMTEXT   NOT NULL,
    signature       TEXT         NOT NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_room_recipient (room_id, recipient_id, id),
    INDEX idx_deal (deal_id),
    INDEX idx_created (created_at),
    FOREIGN KEY (room_id)      REFERENCES chat_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id)    REFERENCES users(id)      ON DELETE CASCADE,
    FOREIGN KEY (recipient_id) REFERENCES users(id)      ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS notification_log (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id    INT UNSIGNED NOT NULL,
    kind       VARCHAR(32)  NOT NULL,
    status     ENUM('sent','failed','skipped') NOT NULL,
    detail     VARCHAR(255) NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_created (created_at),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per pending or historical notification (added v6.9).
-- kind   — drives the icon shown in the dropdown bell
-- link   — relative URL to navigate on click; NULL = non-clickable
-- read_at — NULL = unread
CREATE TABLE IF NOT EXISTS notifications (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id    INT UNSIGNED NOT NULL,
    kind       VARCHAR(24)  NOT NULL,
    title      VARCHAR(160) NOT NULL,
    body       VARCHAR(500) NULL,
    link       VARCHAR(255) NULL,
    read_at    DATETIME     NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_notif_unread (user_id, read_at),
    INDEX idx_notif_recent (user_id, created_at DESC),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deals (
    id                      INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
    public_id               VARCHAR(16)    NOT NULL UNIQUE,
    initiator_id            INT UNSIGNED   NOT NULL,
    counter_id              INT UNSIGNED   NOT NULL,
    role_initiator          ENUM('buyer','seller') NOT NULL,
    chain                   VARCHAR(32)    NOT NULL,
    asset_symbol            VARCHAR(16)    NOT NULL,
    amount                  DECIMAL(36,18) NOT NULL,
    seller_address          VARCHAR(128)   NOT NULL,
    description             VARCHAR(500)   NOT NULL,
    deadline_at             DATETIME       NULL,
    status                  ENUM('proposed','accepted','funded','delivered','completed','cancelled','disputed','resolved')
                            NOT NULL DEFAULT 'proposed',
    tx_hash                 VARCHAR(128)   NULL,
    tx_verified             TINYINT(1)     NOT NULL DEFAULT 0,
    tx_verified_at          DATETIME       NULL,
    tx_block                BIGINT         NULL,
    tx_check_count          INT            NOT NULL DEFAULT 0,
    arbiter_decision        ENUM('refund_buyer','release_seller','split') NULL,
    arbiter_split_buyer_pct TINYINT        NULL,
    arbiter_notes           TEXT           NULL,
    arbiter_resolved_at     DATETIME       NULL,
    created_at              DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_initiator (initiator_id, status),
    INDEX idx_counter   (counter_id,   status),
    INDEX idx_status    (status,        updated_at),
    FOREIGN KEY (initiator_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (counter_id)   REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_signatures (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id    INT UNSIGNED NOT NULL,
    user_id    INT UNSIGNED NOT NULL,
    signed_doc TEXT         NOT NULL,
    signature  TEXT         NOT NULL,
    key_fpr    VARCHAR(128) NOT NULL,
    signed_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_deal_user (deal_id, user_id),
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_events (
    id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id    INT UNSIGNED NOT NULL,
    actor_id   INT UNSIGNED NULL,
    event_kind VARCHAR(32)  NOT NULL,
    payload    TEXT         NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_deal (deal_id, created_at),
    FOREIGN KEY (deal_id)  REFERENCES deals(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_evidence (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id      INT UNSIGNED NOT NULL,
    submitter_id INT UNSIGNED NOT NULL,
    kind         ENUM('text','image','url') NOT NULL DEFAULT 'text',
    body         MEDIUMTEXT   NOT NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_deal (deal_id),
    FOREIGN KEY (deal_id)      REFERENCES deals(id) ON DELETE CASCADE,
    FOREIGN KEY (submitter_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dispute_jurors (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id    INT UNSIGNED NOT NULL,
    juror_id   INT UNSIGNED NOT NULL,
    vote       ENUM('refund_buyer','release_seller','split') NULL,
    voted_at   DATETIME     NULL,
    assigned_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_deal_juror (deal_id, juror_id),
    FOREIGN KEY (deal_id)  REFERENCES deals(id) ON DELETE CASCADE,
    FOREIGN KEY (juror_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS juror_reputation (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    juror_id        INT UNSIGNED NOT NULL UNIQUE,
    deals_judged    INT UNSIGNED NOT NULL DEFAULT 0,
    deals_correct   INT UNSIGNED NOT NULL DEFAULT 0,
    deals_wrong     INT UNSIGNED NOT NULL DEFAULT 0,
    score           DECIMAL(5,2) NOT NULL DEFAULT 100.00,
    last_judged_at  DATETIME     NULL,
    FOREIGN KEY (juror_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_chat_reads (
    user_id      INT UNSIGNED    NOT NULL,
    deal_id      INT UNSIGNED    NOT NULL,
    last_seen_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, deal_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_wallets (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id    INT UNSIGNED NOT NULL,
    chain      VARCHAR(32)  NOT NULL,
    address    VARCHAR(128) NOT NULL,
    label      VARCHAR(64)  NULL,
    is_default TINYINT(1)   NOT NULL DEFAULT 0,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_user_chain_addr (user_id, chain, address),
    INDEX idx_user_chain (user_id, chain),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_listing_meta (
    deal_id           INT UNSIGNED PRIMARY KEY,
    title             VARCHAR(120) NULL,
    category          VARCHAR(40)  NULL,
    condition_text    VARCHAR(40)  NULL,
    delivery_method   VARCHAR(40)  NULL,
    delivery_eta_days SMALLINT UNSIGNED NULL,
    extra_json        TEXT         NULL,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_listing_images (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    deal_id    INT UNSIGNED NOT NULL,
    position   TINYINT UNSIGNED NOT NULL DEFAULT 0,
    mime_type  VARCHAR(32)  NOT NULL DEFAULT 'image/jpeg',
    image_data MEDIUMTEXT   NOT NULL,
    caption    VARCHAR(200) NULL,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
    INDEX idx_deal (deal_id, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS deal_seeds (
    deal_id               INT UNSIGNED NOT NULL PRIMARY KEY,
    server_seed           CHAR(64)     NOT NULL,
    server_seed_hash      CHAR(64)     NOT NULL,
    client_seed_initiator CHAR(64)     NULL,
    client_seed_counter   CHAR(64)     NULL,
    terms_hash            CHAR(64)     NULL,
    combined_fingerprint  CHAR(64)     NULL,
    is_revealed           TINYINT(1)   NOT NULL DEFAULT 0,
    revealed_at           DATETIME     NULL,
    created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Includes all columns added in v6.6 migration (code_nonce, code_hmac,
-- username_at_issue, is_cancelled, fail_count, last_fail_at) — defined
-- inline here so no ALTER TABLE procedure is needed on fresh install.
CREATE TABLE IF NOT EXISTS verification_tokens (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id           INT UNSIGNED NOT NULL UNIQUE,
    code              CHAR(9)      NOT NULL UNIQUE,
    code_hash         CHAR(64)     NOT NULL,
    code_nonce        CHAR(32)     NULL,
    code_hmac         CHAR(64)     NULL,
    username_at_issue VARCHAR(64)  NULL,
    is_used           TINYINT(1)   NOT NULL DEFAULT 0,
    is_cancelled      TINYINT(1)   NOT NULL DEFAULT 0,
    fail_count        INT UNSIGNED NOT NULL DEFAULT 0,
    last_fail_at      DATETIME     NULL,
    used_at           DATETIME     NULL,
    expires_at        DATETIME     NOT NULL,
    created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS verification_payments (
    id              INT UNSIGNED  AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED  NOT NULL,
    verification_id INT UNSIGNED  NOT NULL,
    amount_usd      DECIMAL(10,2) NOT NULL DEFAULT 50.00,
    currency        VARCHAR(10)   NOT NULL DEFAULT 'USD',
    payment_method  VARCHAR(40)   NOT NULL,
    payment_ref     VARCHAR(255)  NULL,
    status          ENUM('pending','completed','failed','refunded') NOT NULL DEFAULT 'pending',
    status_reason   VARCHAR(255)  NULL,
    paid_at         DATETIME      NULL,
    created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)         REFERENCES users(id)               ON DELETE CASCADE,
    FOREIGN KEY (verification_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_status  (status),
    INDEX idx_paid_at (paid_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS telegram_verifications (
    id               INT UNSIGNED   AUTO_INCREMENT PRIMARY KEY,
    user_id          INT UNSIGNED   NOT NULL,
    verification_id  INT UNSIGNED   NOT NULL,
    telegram_user_id BIGINT UNSIGNED NULL,
    message_id       BIGINT UNSIGNED NULL,
    sent_at          DATETIME       NULL,
    delivered_at     DATETIME       NULL,
    code_attempts    INT UNSIGNED   NOT NULL DEFAULT 0,
    last_attempt_at  DATETIME       NULL,
    created_at       DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)         REFERENCES users(id)               ON DELETE CASCADE,
    FOREIGN KEY (verification_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_user_id       (user_id),
    INDEX idx_telegram_user (telegram_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS verification_lockouts (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id      INT UNSIGNED NOT NULL,
    is_permanent TINYINT(1)   NOT NULL DEFAULT 0,
    reason       VARCHAR(120) NOT NULL DEFAULT '',
    expires_at   DATETIME     NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS bot_orders (
    id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id          INT UNSIGNED   NOT NULL,
    token_id         INT UNSIGNED   NOT NULL,
    order_type       ENUM('verification') NOT NULL DEFAULT 'verification',
    status           ENUM('pending','delivered','failed') NOT NULL DEFAULT 'pending',
    telegram_user_id BIGINT UNSIGNED NULL,
    delivered_at     DATETIME       NULL,
    created_at       DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)  REFERENCES users(id)               ON DELETE CASCADE,
    FOREIGN KEY (token_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_status (status),
    INDEX idx_token  (token_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per posted listing.
-- asset_symbol defaults to 'GRAM' — the native TON currency (rebranded
-- from Toncoin in June 2026; the underlying network is still TON).
CREATE TABLE IF NOT EXISTS market_listings (
    id              INT UNSIGNED      NOT NULL AUTO_INCREMENT PRIMARY KEY,
    public_id       VARCHAR(32)       NOT NULL UNIQUE,
    seller_id       INT UNSIGNED      NOT NULL,
    chain           VARCHAR(64)       NOT NULL,
    asset_symbol    VARCHAR(20)       NOT NULL DEFAULT 'GRAM',
    amount          VARCHAR(64)       NOT NULL,
    description     TEXT              NOT NULL,
    title           VARCHAR(120)      NULL,
    category        VARCHAR(40)       NULL,
    condition_val   VARCHAR(40)       NULL,
    delivery_method VARCHAR(40)       NULL,
    delivery_eta    SMALLINT UNSIGNED NULL,
    images_json     MEDIUMTEXT        NULL,
    status          VARCHAR(20)       NOT NULL DEFAULT 'open',
    auto_repost     TINYINT(1)        NOT NULL DEFAULT 0,
    request_count   INT UNSIGNED      NOT NULL DEFAULT 0,
    created_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ml_open     (status, created_at DESC),
    INDEX idx_ml_seller   (seller_id, status),
    INDEX idx_ml_category (category, status),
    INDEX idx_ml_chain    (chain, status),
    FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per buyer request per listing.
-- status: pending → accepted | declined | cancelled
-- deal_id is populated when seller accepts the request.
CREATE TABLE IF NOT EXISTS market_requests (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    public_id  VARCHAR(32)  NOT NULL UNIQUE,
    listing_id INT UNSIGNED NOT NULL,
    buyer_id   INT UNSIGNED NOT NULL,
    message    VARCHAR(300) NULL,
    status     VARCHAR(20)  NOT NULL DEFAULT 'pending',
    deal_id    VARCHAR(64)  NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_mr_listing (listing_id, status),
    INDEX idx_mr_buyer   (buyer_id,   status),
    INDEX idx_mr_pending (listing_id, buyer_id, status),
    FOREIGN KEY (listing_id) REFERENCES market_listings(id) ON DELETE CASCADE,
    FOREIGN KEY (buyer_id)   REFERENCES users(id)           ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
