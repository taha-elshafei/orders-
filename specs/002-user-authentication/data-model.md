# Data Model: User Authentication & Access (002)

**Date**: 2026-11-11 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

All primary keys and all exposed identifiers are UUIDs (constitution).
All timestamps are UTC. All email comparisons are case-insensitive (emails are
stored lower-cased; uniqueness enforced on the lower-cased value).

## Entities

### users

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | `uuid` | PK (`crypto.randomUUID()`) |
| `name` | `varchar(120)` | not null |
| `email` | `varchar(255)` | not null, **unique index on `lower(email)`** |
| `password_hash` | `text` | not null (scrypt: `salt:hash`, hex parts) |
| `role` | `text` | not null, enum `customer \| admin` (check constraint) |
| `email_verified_at` | `timestamptz` | null until verified |
| `is_active` | `boolean` | not null, default `true` |
| `created_at` / `updated_at` | `timestamptz` | not null |

State transitions (verification + activation):
`pending` (no `email_verified_at`) → `verified` → optionally `disabled`
(`is_active=false`). Login requires **verified AND active**.

### sessions

One row per device login; refresh-token rotation happens in-place.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users.id`, not null, indexed |
| `family_id` | `uuid` | not null, indexed — rotation lineage |
| `refresh_token_hash` | `text` | not null, unique — SHA-256 hex of current refresh token |
| `expires_at` | `timestamptz` | not null (refresh lifetime, config-driven) |
| `revoked_at` | `timestamptz` | null — set on revocation (rotation replay or reset) |
| `created_at` / `last_used_at` | `timestamptz` | not null |

Refresh-token lifecycle:
1. **Issue** at login → row with fresh `family_id`.
2. **Rotate** on refresh: same `family_id`, new `refresh_token_hash`, new
   `expires_at`, `last_used_at` updated. Old token stops working (hash replaced).
3. **Replay detection**: presented hash matches neither the current row hash →
   if the session was already rotated (old token presented), revoke **all rows
   with the same `family_id`**.
4. **Revoke on password reset**: all sessions of the user (`revoked_at` set).

### auth_tokens

Single-use, time-limited tokens for email verification and password reset.
Stored as SHA-256 hashes (a DB leak must not yield usable links).

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users.id`, not null, indexed |
| `purpose` | `text` | enum `email_verification \| password_reset` (check) |
| `token_hash` | `text` | not null, unique |
| `expires_at` | `timestamptz` | not null (verification: 24h, reset: 1h — config) |
| `used_at` | `timestamptz` | null — set on consumption |

Semantics: **single-use** (`used_at` set inside the consuming transaction);
`used_at`/expiry ⇒ structured "invalid or expired" error. New
`email_verification` token may be issued only while the account is unverified
(resend flow); issuing a new verification token invalidates previous ones.

## Derived / API-only values (not stored)

- **Access token (JWT, HS256)**: short-lived (15 min, config). Claims: `sub`
  (user UUID), `role`, `sid` (session UUID), `iat`, `exp`. Verified by signature
  only; session/user state re-checked on protected actions.
- **Rate-limit counters**: in-memory (not persisted), keyed by IP and/or email.

## Validation rules (from spec → DTO schemas)

- `name`: non-empty, ≤120 chars, trimmed.
- `email`: RFC-style format, ≤255 chars, lower-cased before uniqueness checks.
- `password`: min 8 chars (config), at least one letter and one digit (config);
  specific guidance in rejection errors.
- `refresh token` / `verification token` / `reset token`: opaque strings from the
  client; validated by lookup, not format.

## Integrity rules

- `lower(email)` uniqueness is a DB constraint (race-safe, FR/edge: concurrent
  registrations → exactly one winner).
- Deleting a user is out of scope; deactivation (`is_active=false`) is the only
  supported lifecycle end for v1.
- All FKs `ON DELETE RESTRICT` (users are never hard-deleted in v1).
