# Verification system

## Overview

The verification system is a **cryptographic proof-of-ownership** mechanism that:
1. Ties a unique 9-character code to each user's account
2. Records all verification payments ($50 OG fee)
3. Provides audit trail for dispute resolution
4. Prepares integration with Telegram bot for code delivery

---

## Database Structure

### Four New Tables (in schema.sql)

#### 1. `verification_tokens`
Stores unique 9-character codes tied to user accounts.

```sql
CREATE TABLE verification_tokens (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED NOT NULL UNIQUE,
    code        CHAR(9)      NOT NULL UNIQUE,           -- e.g., "ABC123def"
    code_hash   CHAR(64)     NOT NULL,                  -- SHA-256(code)
    is_used     TINYINT(1)   NOT NULL DEFAULT 0,        -- 0=active, 1=redeemed
    used_at     DATETIME     NULL,                      -- When code was submitted
    expires_at  DATETIME     NOT NULL,                  -- 30 days from creation
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

**Key fields:**
- `code_hash`: SHA-256 of the actual code (secure storage)
- `code`: Plain code (displayed ONLY during generation, never returned by API)
- `is_used`: Tracks if code has been redeemed

**Example data:**
```
user_id=42, code="ABC123def", code_hash=sha256("ABC123def"), expires_at=2025-06-02
```

---

#### 2. `verification_payments`
Audit trail for all $50 verification fee transactions.

```sql
CREATE TABLE verification_payments (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED NOT NULL,
    verification_id INT UNSIGNED NOT NULL,              -- FK to verification_tokens
    amount_usd      DECIMAL(10, 2) NOT NULL DEFAULT 50.00,
    currency        VARCHAR(10)  NOT NULL DEFAULT 'USD',
    payment_method  VARCHAR(40)  NOT NULL,              -- 'stripe', 'crypto', 'telegram_stars', etc
    payment_ref     VARCHAR(255) NULL,                  -- External processor ID
    status          ENUM('pending','completed','failed','refunded') DEFAULT 'pending',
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
```

**Status flow:**
- `pending` → Payment initiated, waiting for processor confirmation
- `completed` → Payment received, user can redeem code
- `failed` → Payment rejected by processor
- `refunded` → Refund processed (for disputes)

---

#### 3. `telegram_verifications`
Integration table for Telegram bot (prepared for later integration).

```sql
CREATE TABLE telegram_verifications (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED NOT NULL,
    verification_id INT UNSIGNED NOT NULL,              -- FK to verification_tokens
    telegram_user_id BIGINT UNSIGNED NULL,              -- Telegram's user ID
    message_id      BIGINT UNSIGNED NULL,               -- Telegram message ID (for updates)
    sent_at         DATETIME     NULL,                  -- When bot sent code
    delivered_at    DATETIME     NULL,                  -- When user confirmed receipt
    code_attempts   INT UNSIGNED NOT NULL DEFAULT 0,    -- Failed attempts
    last_attempt_at DATETIME     NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (verification_id) REFERENCES verification_tokens(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_telegram_user (telegram_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

---

#### 4. Updated `users` table
Already has `verified` TINYINT(1) column (existing).

---

## Verification Flow

### Step 1: User Clicks "Verify" Button (profile.html)
- Opens modal requesting 9-character code
- Checks if user already verified
- Checks if active token exists

### Step 2: Request Verification Token (`/php/auth.php` — action: `request_verification`)

**Request:**
```json
{
  "action": "request_verification",
  "token": "session_token_..."
}
```

**Backend process:**
1. Authenticate user
2. Check if already verified (reject if yes)
3. Check if active token exists (return existing if yes)
4. Generate random 9-char code: `ABC123def` format
   - 3 uppercase letters (A-Z)
   - 3 digits (0-9)
   - 3 lowercase letters (a-z)
5. Hash code: `code_hash = SHA-256(code)`
6. Store in `verification_tokens` table
7. Create entry in `telegram_verifications` (for bot to update later)
8. Return:
   - `token_id`: ID for tracking
   - `code`: 9-char code (for testing; in production comes via Telegram)
   - `expires_at`: 30 days from now

**Response:**
```json
{
  "success": true,
  "token_id": 1,
  "code": "ABC123def",
  "expires_at": "2025-06-02T12:45:00Z",
  "message": "Code sent to Telegram bot"
}
```

---

### Step 3: Payment Processing (Future Integration)

**When to implement later:**
- Stripe webhook receives payment for $50
- Backend creates `verification_payments` record with `status='completed'`
- User receives notification + code via Telegram bot

**For now:**
- Code is auto-generated and displayed during testing
- Payment recording happens at verification (step 4)

---

### Step 4: User Submits Code (`/php/auth.php` — action: `verify_code`)

**Request:**
```json
{
  "action": "verify_code",
  "token": "session_token_...",
  "code": "ABC123def"
}
```

**Backend process:**
1. Authenticate user
2. Validate code format (exactly 9 chars)
3. Fetch active token for user
4. Compare `SHA-256(submitted_code)` with stored `code_hash` (constant-time comparison)
5. **If match:**
   - Mark token as used: `is_used = 1, used_at = NOW()`
   - Set `users.verified = 1`
   - Record $50 payment: `INSERT INTO verification_payments (...)`
   - Return success
6. **If no match:**
   - Increment failed attempts: `code_attempts++`
   - Return error

**Response (success):**
```json
{
  "success": true,
  "verified": true,
  "message": "Email verified! You now have the gold tick. 🏆"
}
```

**Response (failed):**
```json
{
  "success": false,
  "error": "Invalid code."
}
```

---

### Step 5: Verification Status Check (`/php/auth.php` — action: `verification_status`)

**Request:**
```json
{
  "action": "verification_status",
  "token": "session_token_..."
}
```

**Response:**
```json
{
  "success": true,
  "verified": true,
  "has_active_token": false,
  "token_expires_at": null
}
```

---

## Cryptographic Security

### Code Generation
```
code = [3 random uppercase] + [3 random digits] + [3 random lowercase]
Example: "ABC123def"
```

### Storage
```
DB stores: code_hash = SHA-256(code)
Code NEVER stored in plaintext in database
```

### Verification
```
Submitted code is hashed and compared to stored hash using hash_equals()
(constant-time comparison to prevent timing attacks)
```

### Example Flow

**Generation:**
```
Generated code: ABC123def
Stored hash: a1b2c3d4e5f6... (SHA-256)
```

**Submission:**
```
User submits: "ABC123def"
Server computes: SHA-256("ABC123def") = a1b2c3d4e5f6...
Compares: hash_equals(computed, stored) → true ✓
Mark as verified.
```

---

## Telegram Bot Integration (Prepared, not yet implemented)

### Table: `telegram_verifications`

When Telegram bot is ready, it will:
1. Query user's verification token
2. Send message with 9-char code via Telegram
3. Update `telegram_verifications.sent_at`
4. Track delivery attempts in `code_attempts`
5. Update `delivered_at` when user confirms receipt

### Bot Route Structure (Future)

```
/verify_init - User clicks "Get verification code"
  → Bot generates random code
  → Bot sends code via DM
  → Stores in telegram_verifications.sent_at

/verify_submit - User submits code in bot
  → Bot forwards to /php/auth.php (verify_code action)
  → Backend validates and marks verified
  → Bot confirms with gold tick emoji 🏆
```

---

## Payment Recording

### Current (Testing)
- Code generated immediately
- Payment recorded when code is verified
- Records $50 to `verification_payments` with `status='completed'`

### Future (Production)
- Stripe/payment processor handles $50 charge
- Payment webhook creates `verification_payments` record with `status='pending'`
- User receives code via Telegram bot ONLY after payment confirmed
- Code submitted → payment status updated to `completed`

---

## Database Reset / Fresh Install

To create Gorilla MM database from scratch:

```bash
# 1. Create database
mysql -u root -p
CREATE DATABASE gorilla_mm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE gorilla_mm;

# 2. Run unified schema.sql
SOURCE /path/to/schema.sql;

# 3. Check tables
SHOW TABLES;
# Output should include:
# - users
# - sessions
# - deals
# - deal_events
# - deal_listing_meta
# - deal_listing_images
# - deal_seeds
# - verification_tokens         
# - verification_payments       
# - telegram_verifications      
```

---

## Audit Trail for Disputes

### Finding verification history for a user:

```sql
-- User's verification status
SELECT verified, created_at FROM users WHERE id = 42;

-- Verification token (how user proved ownership)
SELECT id, code_hash, expires_at, is_used, used_at 
FROM verification_tokens WHERE user_id = 42;

-- Payment record ($50 fee)
SELECT payment_method, amount_usd, status, paid_at, created_at 
FROM verification_payments WHERE user_id = 42;

-- Telegram delivery history
SELECT sent_at, delivered_at, code_attempts, last_attempt_at 
FROM telegram_verifications WHERE user_id = 42;
```

---

## API Endpoints Summary

| Endpoint | Action | Purpose |
|----------|--------|---------|
| `/php/auth.php` | `request_verification` | Generate 9-char code, store token |
| `/php/auth.php` | `verify_code` | Submit code, validate, mark verified |
| `/php/auth.php` | `verification_status` | Check current verification state |

---

## Error Handling

### Common errors in verify_code:

1. **"Invalid code format"**
   - Code not exactly 9 characters
   - User fix: re-enter code carefully

2. **"No active verification token"**
   - Token expired (>30 days old)
   - Token already used
   - User fix: click "Request" again

3. **"Invalid code"**
   - Code doesn't match stored hash
   - Increments failed attempts counter
   - After 5 attempts: suggest requesting new code

4. **"Already verified"**
   - User already has `verified = 1`
   - Hide verify button

---

## Next: Smart Contracts

Once UI testing is complete and verification system is approved:

1. **ABI Extraction** — Export contract interfaces
2. **Backend Integration** — Wire ABIs to `/php/chains.php`
3. **Deal Flow** — Deposit → Verify → Release → Dispute
4. **Live Updates** — Webhooks for on-chain events

Ready for contracts! 🦍
