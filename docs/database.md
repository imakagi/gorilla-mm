# Gorilla MM Database Setup & Migration Guide

## Fresh Install (New Database)

### 1. Create Database
```bash
mysql -u root -p
```

```sql
CREATE DATABASE gorilla_mm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE gorilla_mm;
```

### 2. Run Unified Schema
```sql
SOURCE /path/to/schema.sql;
```

This creates all tables including:
- `users` (with `verified` column)
- `sessions`
- `deals`, `deal_events`
- `deal_listing_meta`, `deal_listing_images`
- `deal_seeds`
- `verification_tokens`
- `verification_payments`
- `telegram_verifications`
- Plus others

### 3. Verify Installation
```sql
SHOW TABLES;
-- Should show 15+ tables

DESCRIBE verification_tokens;
-- Check structure
```

---

## Upgrading Existing Installation (v6.4 → v6.5)

### For existing users (from earlier versions):

#### Step 1: Backup existing database
```bash
mysqldump -u root -p gorilla_mm > backup_v64.sql
```

#### Step 2: Run schema.sql
The `IF NOT EXISTS` clauses make it safe to re-run:

```sql
USE gorilla_mm;
SOURCE schema.sql;
```

#### Step 3: Check what was added
```sql
SHOW TABLES LIKE 'verification%';
SHOW TABLES LIKE 'telegram%';
```

If tables don't exist, manually run:

```sql
-- Verification Tokens
CREATE TABLE IF NOT EXISTS verification_tokens (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED NOT NULL UNIQUE,
    code        CHAR(9)      NOT NULL UNIQUE,
    code_hash   CHAR(64)     NOT NULL,
    is_used     TINYINT(1)   NOT NULL DEFAULT 0,
    used_at     DATETIME     NULL,
    expires_at  DATETIME     NOT NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Verification Payments
CREATE TABLE IF NOT EXISTS verification_payments (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED NOT NULL,
    verification_id INT UNSIGNED NOT NULL,
    amount_usd      DECIMAL(10, 2) NOT NULL DEFAULT 50.00,
    currency        VARCHAR(10)  NOT NULL DEFAULT 'USD',
    payment_method  VARCHAR(40)  NOT NULL,
    payment_ref     VARCHAR(255) NULL,
    status          ENUM('pending','completed','failed','refunded') NOT NULL DEFAULT 'pending',
    status_reason   VARCHAR(255) NULL,
    paid_at         DATETIME     NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (verification_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_status (status),
    INDEX idx_paid_at (paid_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Telegram Verifications
CREATE TABLE IF NOT EXISTS telegram_verifications (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED NOT NULL,
    verification_id INT UNSIGNED NOT NULL,
    telegram_user_id BIGINT UNSIGNED NULL,
    message_id      BIGINT UNSIGNED NULL,
    sent_at         DATETIME     NULL,
    delivered_at    DATETIME     NULL,
    code_attempts   INT UNSIGNED NOT NULL DEFAULT 0,
    last_attempt_at DATETIME     NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (verification_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_telegram_user (telegram_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

#### Step 4: Verify `users` table has `verified` column
```sql
DESCRIBE users;
-- Look for: verified TINYINT(1) NOT NULL DEFAULT 0
```

If missing, add it:
```sql
ALTER TABLE users ADD COLUMN verified TINYINT(1) NOT NULL DEFAULT 0 AFTER avatar;
```

---

## Verification System Setup

### Initialize First User's Verification Token (For Testing)

```sql
-- Generate token for user_id=1
INSERT INTO verification_tokens (
    user_id, 
    code, 
    code_hash, 
    is_used, 
    expires_at
) VALUES (
    1,
    'ABC123def',
    SHA2('ABC123def', 256),
    0,
    DATE_ADD(NOW(), INTERVAL 30 DAY)
);

-- Check it
SELECT * FROM verification_tokens WHERE user_id = 1;
```

### Simulate Payment Recording

```sql
INSERT INTO verification_payments (
    user_id,
    verification_id,
    amount_usd,
    payment_method,
    status,
    paid_at
) VALUES (
    1,
    1,
    50.00,
    'test_verification',
    'completed',
    NOW()
);

-- Mark user as verified
UPDATE users SET verified = 1 WHERE id = 1;
```

---

## PHP Configuration

### env.php or config.php

Make sure database connection is set:

```php
<?php
$DB_HOST = 'localhost';
$DB_USER = 'root';
$DB_PASS = 'your_password';
$DB_NAME = 'gorilla_mm';

try {
    $pdo = new PDO(
        "mysql:host=$DB_HOST;dbname=$DB_NAME;charset=utf8mb4",
        $DB_USER,
        $DB_PASS,
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
    );
} catch (PDOException $e) {
    die('Database connection failed: ' . $e->getMessage());
}
```

---

## Testing the Verification Flow

### 1. Frontend Test

```
1. Login to dashboard
2. Click "Profile" → "Get the gold tick"
3. Modal opens asking for 9-char code
4. Enter: "ABC123def" (or whatever you generated)
5. Click "Verify account"
6. Should see: "Your account now has the gold tick. 🏆"
7. Reload page → gold tick icon appears next to username
```

### 2. Database Test

```sql
-- Check token was used
SELECT is_used, used_at FROM verification_tokens WHERE user_id = 1;

-- Check payment was recorded
SELECT * FROM verification_payments WHERE user_id = 1;

-- Check user is verified
SELECT verified FROM users WHERE id = 1;
```

---

## Tables Quick Reference

### verification_tokens (9-char codes)
```
user_id        → Which user
code           → "ABC123def" (shown during generation)
code_hash      → SHA-256 hash (stored securely)
is_used        → 0 = active, 1 = redeemed
expires_at     → Expires after 30 days
created_at     → When generated
```

### verification_payments (Audit trail)
```
user_id        → Who paid
verification_id → Links to token
amount_usd     → Always $50.00
payment_method → 'stripe', 'crypto', 'telegram_stars', 'test_verification', etc
status         → pending | completed | failed | refunded
paid_at        → When payment confirmed
```

### telegram_verifications (Bot integration)
```
user_id        → Who's verifying
verification_id → Links to token
telegram_user_id → Telegram's user ID (filled by bot later)
sent_at        → When bot sent code
delivered_at   → When user confirmed in Telegram
code_attempts  → How many wrong tries
```

---

## Troubleshooting

### "No active verification token"
- Token expired (>30 days)
- Click "Verify" again to generate new token

### "Invalid code"
- Code doesn't match stored hash
- Verify you're entering exactly 9 characters
- Try requesting a new token

### User shows verified but shouldn't be
```sql
-- Check payment status
SELECT status FROM verification_payments WHERE user_id = ?;
-- Should be 'completed'

-- Force recheck
SELECT verified FROM users WHERE id = ?;
-- Should be 1
```

### Reset user's verified status (admin)
```sql
UPDATE users SET verified = 0 WHERE id = ?;
DELETE FROM verification_tokens WHERE user_id = ?;
DELETE FROM verification_payments WHERE user_id = ?;
```

---

## Production Deployment

### Before going live:

1. ✓ Run full schema.sql on production database
2. ✓ Test verification flow with test user
3. ✓ Verify all tables created successfully
4. ✓ Set up Stripe/payment processor (when ready)
5. ✓ Configure Telegram bot (future)
6. ✓ Set up email notifications (optional)

### Ongoing maintenance:

- Monitor `verification_payments.status` for failed/pending
- Clean up expired tokens: `DELETE FROM verification_tokens WHERE expires_at < NOW()`
- Audit user verifications: `SELECT COUNT(*) FROM users WHERE verified = 1`

---

## Next Steps

1. **Test the UI** (frontend verification flow)
2. **Verify database setup** (check all tables exist)
3. **Test payment recording** (simulate $50 charge)
4. **Deploy verification system** (move to production)
5. **Build Telegram bot** (integrate code delivery)
6. **Start contracts development** (EVM, Solana, TON, Bitcoin)

🎉 You're ready!
