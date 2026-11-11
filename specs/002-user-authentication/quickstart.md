# Quickstart: User Authentication & Access (002)

End-to-end validation guide. Prerequisites, setup, run commands, and the scenarios
that prove the feature works — without implementation code (see
[data-model.md](./data-model.md) and [contracts/auth-api.md](./contracts/auth-api.md)).

## Prerequisites

- Node.js 26 LTS installed
- PostgreSQL 18 running as the local Windows service (installed at
  `C:\Program Files\PostgreSQL\18`)
- A created dev database `orders` and test database `orders_test`
  (superuser credentials live in `.env`, never committed)

## Setup (once)

```powershell
npm install
Copy-Item .env.example .env   # then fill: DB_*, JWT_SECRET, MAIL_* values
npx knex migrate:latest       # apply migrations to `orders` (dev)
npm run dev                   # tsx watch — starts on http://localhost:3000
```

CI/local full check (matches the pipeline):

```powershell
npm run lint ; npm run typecheck ; npm test ; npx knex migrate:latest --env test
```

## Validation Scenarios

### S1 — Register + verify + login (spec US1–US3)

1. `POST /api/auth/register` with a new email → expect **201**, user id is a
   UUID, `emailVerified: false`, and a verification link printed in the dev log
   (console mail transport).
2. Open/POST that link's token to `/api/auth/verify-email` → expect **200**
   `verified: true`. Repeat the same token → expect **400 TOKEN_ALREADY_USED**.
3. `POST /api/auth/login` with correct credentials → expect **200** with
   `accessToken` (JWT) + `refreshToken` + user payload with role `customer`.

### S2 — Wrong credentials + lockout (US3, rate limiting)

1. Login with a wrong password → **401 AUTH_INVALID_CREDENTIALS** (same response
   body as an unknown email).
2. Repeat 5 times → the 6th attempt returns **429 AUTH_RATE_LIMITED**.

### S3 — Access control (US6–US7)

1. `GET /api/users/me` with `Authorization: Bearer <accessToken>` → **200** with
   the caller's user.
2. Same call without the header → **401 AUTH_TOKEN_REQUIRED**; with a garbage
   token → **401 AUTH_TOKEN_INVALID**.
3. `GET /api/admin/ping` with the customer token → **403 AUTH_PERMISSION_DENIED**;
   with a seeded admin token → **200 { "pong": true }**.
4. Wait out the access-token TTL (or set it to 15s in `.env` for the test) →
   protected call returns **401 AUTH_TOKEN_EXPIRED**.

### S4 — Refresh rotation + replay detection (US4)

1. `POST /api/auth/refresh` with the current refresh token → **200** with new
   token pair.
2. Replay the **old** refresh token → **401 SESSION_REUSE_DETECTED**; the new
   refresh token from step 1 now also fails (**401 SESSION_EXPIRED**) because the
   whole family was revoked.

### S5 — Password reset (US5)

1. `POST /api/auth/forgot-password` with any email (even unregistered) → **202
   `sent: true`**; link appears in the dev log only if the email is registered.
2. Consume the reset link with a new password → **200 reset: true**.
3. Old access/refresh tokens no longer work (sessions revoked); login works with
   the new password only.
4. Reuse the same reset token → **400 TOKEN_ALREADY_USED**.

### S6 — Observability checks

- Every response above carries `x-correlation-id`; grepping the dev log by that
  id shows the full request story.
- `/api/health` returns **200 { "status": "ok" }**.
- Log search for `password`, `refreshToken`, `accessToken` values from any
  request → **0 hits** (secrets never logged).

## Expected Outcomes

All scenarios S1–S6 pass manually **and** exist as automated integration tests
(`tests/integration/*.spec.ts`), which is what CI runs. Fresh `migrate:latest`
on `orders_test` before the suite must succeed (Principle IV).

## Manual validation log (T049)

**2026-11-11** — full run against `node dist/app/server.js` (real `orders`
database, seeded admin via `npm run seed:admin`, server env overrides:
`ACCESS_TOKEN_TTL=15s` for the S3.4 wait, `RATE_GENERIC_MAX=20` so one manual
session fits under the register/forgot/reset windows).

Result: **27/27 checks PASS** — every scenario S0–S6 above, including:

- S1 register → verify → reuse → login (all exact codes)
- S2 byte-identical 401 envelopes + 6th-attempt lockout (429)
- S3 `/users/me` matrix, RBAC 403/401 ordering, 15s-TTL expiry
- S4 rotation + replay detection + family-wide revocation
- S5 no-leak 202s, full reset, old password + pre-reset refresh dead,
  single-use token
- S6 correlation ids on every response, zero password/refresh-token material
  in the log (verification links in the dev log are the console transport's
  documented dev behavior)
