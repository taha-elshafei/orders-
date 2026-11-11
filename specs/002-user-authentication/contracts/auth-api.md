# HTTP API Contract: Auth (002)

**Date**: 2026-11-11 | **Spec**: [spec.md](./spec.md)

- Base path: `/api`
- Content type: `application/json` for all requests/responses
- All ids in requests/responses are UUIDs
- Correlation: every response carries `x-correlation-id` (from request header or
  generated); the same id appears in logs

## Error envelope (uniform, centralized)

Every non-2xx response:

```json
{
  "error": {
    "code": "AUTH_INVALID_CREDENTIALS",
    "message": "Invalid email or password.",
    "details": []
  }
}
```

`details` is an array of `{ field, message }` for validation errors (400).
Core codes: `VALIDATION_ERROR` (400), `AUTH_INVALID_CREDENTIALS` (401),
`AUTH_TOKEN_REQUIRED` (401), `AUTH_TOKEN_EXPIRED` (401),
`AUTH_TOKEN_INVALID` (401), `AUTH_EMAIL_NOT_VERIFIED` (403),
`AUTH_ACCOUNT_DISABLED` (403), `AUTH_PERMISSION_DENIED` (403),
`AUTH_RATE_LIMITED` (429), `TOKEN_ALREADY_USED` (400), `NOT_FOUND` (404).

## Endpoints

### POST /api/auth/register — create account (public)

Request body (validated server-side):

```json
{ "name": "Abdullah", "email": "Abdullah@Example.COM", "password": "passw0rd123" }
```

- `201` → `{ "user": { "id": "<uuid>", "name": "Abdullah",
  "email": "abdullah@example.com", "role": "customer",
  "emailVerified": false } }` — account pending verification; verification email
  sent (or queued; dev console transport prints the link).
- `400 VALIDATION_ERROR` — field errors.
- `409` code `AUTH_EMAIL_ALREADY_USED` — case-insensitive duplicate.
- `429 AUTH_RATE_LIMITED` — registration spam protection.

### POST /api/auth/verify-email — consume verification link (public)

Request: `{ "token": "<opaque token from email link>" }`

- `200` → `{ "verified": true }` — account becomes verified; token consumed.
- `400 TOKEN_ALREADY_USED` — link already consumed.
- `400` code `TOKEN_INVALID_OR_EXPIRED`.

### POST /api/auth/resend-verification — resend email (public)

Request: `{ "email": "..." }` → always `202 { "sent": true }` (never reveals
whether the email is registered or already verified). Rate-limited.

### POST /api/auth/login — sign in (public)

Request: `{ "email": "...", "password": "..." }`

- `200` →
  `{ "user": { "id": "<uuid>", "name": "...", "email": "...", "role": "customer" },
     "accessToken": "<jwt>", "refreshToken": "<opaque>" }`
  Access token TTL 15 min; refresh TTL 7 days (config).
  **Cookie transport (browser SPA):** the refresh token is ALSO set as an
  httpOnly cookie `orders_rt` (`HttpOnly; SameSite=Strict; Path=/api/auth;`
  `Max-Age=REFRESH_TOKEN_TTL`). The JSON body keeps working for non-browser
  clients.
- `401 AUTH_INVALID_CREDENTIALS` — unknown email OR wrong password (identical).
- `403 AUTH_EMAIL_NOT_VERIFIED` / `AUTH_ACCOUNT_DISABLED`.
- `429 AUTH_RATE_LIMITED` — after failure threshold (5/15 min per email+IP).

### POST /api/auth/refresh — rotate session (public)

Request: `{ "refreshToken": "<opaque>" }` **or cookie-only** — browsers may
send just the `orders_rt` httpOnly cookie with an empty body. Body wins when
both are present.

- `200` → `{ "accessToken": "<jwt>", "refreshToken": "<new opaque>" }`
  (rotation: old token dead; same `family_id`) + the `orders_rt` cookie is
  re-set with the new token.
- `401` code `SESSION_EXPIRED` — unknown/expired/revoked token, **or neither
  cookie nor body token provided**.
- `401` code `SESSION_REUSE_DETECTED` — rotated token replayed; **entire
  `family_id` revoked**; user must log in again.

### POST /api/auth/logout — revoke current session (access token required)

- `204` → the caller's CURRENT session only is revoked (reason `logout`;
  other devices stay signed in) and the `orders_rt` cookie is cleared.
  The access token dies immediately (guard session re-check).
- `401 AUTH_TOKEN_REQUIRED` (no token) / `AUTH_TOKEN_EXPIRED` /
  `AUTH_TOKEN_INVALID` / `SESSION_EXPIRED`.

### POST /api/auth/forgot-password — request reset (public)

Request: `{ "email": "..." }` → always `202 { "sent": true }` (never reveals
whether the email exists). Rate-limited. Reset link valid 1 hour.

### POST /api/auth/reset-password — set new password (public)

Request: `{ "token": "<opaque>", "password": "<new password>" }`

- `200` → `{ "reset": true }` — password replaced, token consumed, **all
  sessions of the user revoked**.
- `400 TOKEN_ALREADY_USED` / `TOKEN_INVALID_OR_EXPIRED`.
- `400 VALIDATION_ERROR` — password policy violation.

### GET /api/users/me — protected sample (access token required)

- `200` → current user from the verified token (re-checks session + user state).
- `401 AUTH_TOKEN_REQUIRED` (no token) / `AUTH_TOKEN_EXPIRED` /
  `AUTH_TOKEN_INVALID`.
- `401` code `SESSION_EXPIRED` — valid JWT but session revoked/disabled.

### GET /api/admin/ping — admin-only sample (RBAC proof)

- `200` → `{ "pong": true }` for admin-role access tokens.
- `403 AUTH_PERMISSION_DENIED` for customer-role tokens (after auth passes).

### GET /api/health — liveness (public)

- `200` → `{ "status": "ok" }` (process + db reachable).

## Conventions

- Tokens travel as `Authorization: Bearer <accessToken>` on protected endpoints.
- No secrets, passwords, or raw tokens are ever logged; security events are
  logged with `code`, `userId` (where known), and correlation id.
- All list responses in this feature are single objects (no pagination needed —
  no user-facing lists in auth).
