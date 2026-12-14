# Gorilla MM

Signed peer-to-peer crypto deals with on-chain payment verification.
Two parties agree on terms, both sign the canonical agreement, the buyer
pays on TON, and the server verifies the transaction on-chain before the
deal moves forward. Gorilla MM never custodies funds.

![Gorilla MM sign-in](docs/screenshot-login.png)

## How a deal flows

`proposed → accepted → funded → delivered → completed`

Either party can open a dispute from an active state; disputed deals
freeze until resolved. Cancellation is only possible before funding.

1. Seller creates a deal (or posts a listing on the open market).
2. Both parties sign the canonical deal terms with their RSA-PSS keys.
   Signatures and the signed document are stored verbatim, so anyone
   can re-verify them later.
3. Buyer pays the seller directly on TON with the deal memo.
4. Server checks the transaction against the chain: amount, recipient
   and memo must all match.
5. Seller delivers, buyer confirms, deal completes.
6. Telegram pings both parties on every state change.

## Features

- Deal state machine with signed terms, evidence uploads and disputes
- Open market: public listings, buyer requests, accept-to-deal
- TON payment verification (amount / recipient / memo, finality check)
- End-to-end encrypted chat (RSA-OAEP + AES-GCM), per-deal rooms
- Accounts with 2FA, Telegram login/linking, saved wallets, trust logs
- In-app + Telegram notifications, 5-language UI, dark/light themes

## Stack

Vanilla HTML/CSS/JS frontend, PHP 8.1+ API, MySQL/MariaDB.
One Composer dependency (`vlucas/phpdotenv`). No build step.

## Run locally

```bash
composer install
cp .env.example .env        # fill in DB + secrets
mysql -u root -p -e "CREATE DATABASE gorilla_mm"
mysql -u root -p gorilla_mm < schema.sql
php -S localhost:8000
```

Open http://localhost:8000. `schema.sql` is the single source of truth
for a fresh install; older upgrade steps live in `docs/migrations/`.

## Tests

```bash
php tests/run.php
```

Covers the pure helpers: amount matching, address/tx validation,
TON address normalisation, origin/CIDR checks and escaping.

## Security notes

- Secrets come from the environment only; the app refuses to boot
  without them. See `.env.example`.
- Non-custodial by design: payment goes buyer → seller, the server
  only verifies.
- Rate-limited auth, generic client errors, security headers and
  blocked internal endpoints via `.htaccess` on Apache.

## Docs

- `docs/database.md` — schema and upgrade notes
- `docs/verification.md` — account verification system
- `docs/changelog.md` — version history

## Status

Working product, actively developed. Dispute juror tables exist in the
schema; the council voting flow is not wired up yet.

## License

MIT
