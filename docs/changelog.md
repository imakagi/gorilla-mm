# Changelog

## v7.0
- Open market: public listings and buyer requests that convert to deals.
- TON-focused payment verification with deal memo matching.

## v6.x
- Rebrand to Gorilla MM.
- Pivoted from handle tracking to signed P2P deal escrow: both parties
  sign canonical terms, buyer pays seller directly, server verifies
  on-chain. Disputes, evidence, deal events and trust logs.
- Dark/light themes, Telegram notifications on state changes,
  saved wallets, account verification.
- Dispute juror schema (voting flow not wired up yet).

## v5
- Multi-page UI, production hardening: security headers, auth rate
  limiting, generic client errors, WebCrypto guard for chat.

Older upgrade SQL lives in `docs/migrations/`. Fresh installs only
need `schema.sql`.
