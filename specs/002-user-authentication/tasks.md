---

description: "Task list for User Authentication & Access (002)"
---

# Tasks: User Authentication & Access

**Input**: Design documents from `/specs/002-user-authentication/`

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/auth-api.md ✅ | quickstart.md ✅

**Tests**: INCLUDED — Constitution Principle VII mandates service/repository
tests and automated critical-flow tests (see spec SC criteria).

**Organization**: Tasks grouped by user story; each phase is an independently
testable increment. Exact file paths included in every task.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependencies on incomplete tasks)
- **[Story]**: user story this task belongs to ([US1]…[US7])

## Path Conventions

Single web-service project (per plan.md): `src/`, `migrations/`, `tests/`,
`.github/workflows/` at repository root.

---

## Phase 1: Setup (Project Initialization)

**Purpose**: Empty repo → runnable typed TypeScript project

- [x] T001 Initialize npm project with `"type": "module"` and strict TypeScript
      config: create `package.json` (scripts: `dev` = `tsx watch src/app/server.ts`,
      `build` = `tsc`, `test` = `vitest run`, `lint`, `typecheck`),
      `tsconfig.json` (strict, NodeNext, outDir `dist`), and install dependencies
      from plan.md/research.md: express@5, knex, pg, zod, jose, nodemailer, pino,
      dotenv + dev deps: typescript, tsx, vitest, supertest,
      @types/express, @types/pg, @types/supertest, eslint, typescript-eslint
- [x] T002 Create project skeleton directories per plan.md structure:
      `src/app/modules/users/`, `src/lib/{auth,config,db,error,http,logger,validation}/`,
      `src/pkg/mailer/`, `migrations/`, `tests/{unit,integration}/`
- [x] T003 [P] Create `.gitignore` (node_modules, dist, .env, logs) and
      `.env.example` documenting every config key in
      `src/lib/config/config.ts` contract: `PORT`, `NODE_ENV`, `DB_CLIENT`,
      `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` (dev `orders`,
      test `orders_test`), `JWT_SECRET`, `ACCESS_TOKEN_TTL=15m`,
      `REFRESH_TOKEN_TTL=7d`, `VERIFY_TOKEN_TTL=24h`, `RESET_TOKEN_TTL=1h`,
      `PASSWORD_MIN_LENGTH=8`, `MAIL_TRANSPORT=console|smtp`, `SMTP_*` keys,
      rate-limit keys (`RATE_LOGIN_MAX=5`, `RATE_LOGIN_WINDOW=15m`,
      `RATE_GENERIC_MAX=3`, `RATE_GENERIC_WINDOW=1h`)
- [x] T004 [P] Configure ESLint flat config with typescript-eslint (strict,
      type-checked rules) in `eslint.config.js`; `npm run lint` passes on an
      empty tree

**Checkpoint**: `npm run typecheck && npm run lint && npm run build` all pass.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared `lib/` infrastructure + database schema — MUST be complete
before ANY user story work begins

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [ ] T005 Implement typed config loader in `src/lib/config/config.ts`: parse +
      validate all `.env` keys from T003 via zod, expose typed `config` object,
      throw a clear fatal error on missing/invalid values at boot
- [ ] T006 [P] Implement structured logger in `src/lib/logger/logger.ts`: pino
      instance (JSON output), redact list covering `password`,
      `passwordHash`, `accessToken`, `refreshToken`, `token`, `authorization`;
      export child-logger factory with `correlationId` binding
- [ ] T007 [P] Implement error infrastructure in `src/lib/error/app-error.ts`:
      `AppError` base class with `code`, `httpStatus`, `details[]`; helper
      factories for the core codes from contracts/auth-api.md
      (`VALIDATION_ERROR` 400, `NOT_FOUND` 404, `AUTH_RATE_LIMITED` 429, …);
      module errors extend it
- [ ] T008 Implement centralized error middleware in
      `src/lib/http/error-middleware.ts`: catches `AppError` → uniform error
      envelope `{ error: { code, message, details } }` per contract; catches
      unknown errors → 500 `INTERNAL_ERROR` (logged with stack, envelope hides
      internals); wires pino logger (no secrets — relies on T006 redaction)
- [ ] T009 [P] Implement Knex setup in `src/lib/db/db.ts`: knex instance from
      `config` (per-env connection), SQLite-free strict PG client, exported
      `migrateLatest(db)` helper; register `knexfile.ts` at repo root for CLI
      use with `dev`/`test` environments pointing to `orders`/`orders_test`
- [ ] T010 Create migration `migrations/20261111000001_create_users.ts` per
      data-model.md: `users` table — `id` uuid PK, `name` varchar(120) not
      null, `email` varchar(255) not null, `password_hash` text not null,
      `role` text not null check in ('customer','admin'),
      `email_verified_at` timestamptz null, `is_active` boolean not null
      default true, `created_at`/`updated_at` timestamptz not null; unique
      functional index on `lower(email)`
- [ ] T011 [P] Create migration
      `migrations/20261111000002_create_sessions.ts`: `sessions` — `id` uuid PK,
      `user_id` uuid not null FK→users.id ON DELETE RESTRICT (indexed),
      `family_id` uuid not null (indexed), `refresh_token_hash` text not null
      unique, `expires_at` timestamptz not null, `revoked_at` timestamptz null,
      `created_at`/`last_used_at` timestamptz not null
- [ ] T012 [P] Create migration
      `migrations/20261111000003_create_auth_tokens.ts`: `auth_tokens` — `id`
      uuid PK, `user_id` uuid not null FK→users.id ON DELETE RESTRICT
      (indexed), `purpose` text not null check in
      ('email_verification','password_reset'), `token_hash` text not null
      unique, `expires_at` timestamptz not null, `used_at` timestamptz null
- [ ] T013 [P] Implement zod validation helper in
      `src/lib/validation/validate.ts`: `parseBody(schema, body)` → typed value
      or throws 400 `VALIDATION_ERROR` AppError with
      `details[{field, message}]` from zod issues (server-side only, Principle V)
- [ ] T014 Implement HTTP server factory in `src/lib/http/server.ts`: creates
      Express app, JSON body parsing with size limit, correlation-id middleware
      (reads `x-correlation-id` or generates UUID, echoes on response, exposes
      to logger), mounts `/api/health` → `200 { "status": "ok" }`, mounts
      error middleware last; export `createApp(config)` for tests (supertest)
      and `src/app/app.ts` composing it
- [ ] T015 Implement auth primitives in `src/lib/auth/password.ts` (scrypt via
      node:crypto: `hashPassword(plain)` → `salt:hash` hex string,
      `verifyPassword(plain, stored)` constant-time compare) and
      `src/lib/auth/jwt.ts` (jose HS256: `signAccessToken({sub, role, sid})`,
      `verifyAccessToken(token)` → claims or typed AUTH_TOKEN_EXPIRED/
      AUTH_TOKEN_INVALID errors; TTLs from config)
- [ ] T016 [P] Implement opaque token utility in `src/lib/auth/tokens.ts`:
      `generateOpaqueToken()` (crypto.randomBytes, base64url), `hashToken()`
      (SHA-256 hex) — used for refresh/verification/reset tokens; raw token
      exists only in memory/email, only its hash is persisted
- [ ] T017 Implement users module data layer: `src/app/modules/users/user.entity.ts`
      (User type: id, name, email, passwordHash, role, emailVerifiedAt,
      isActive, createdAt; `toPublicUser()` mapper that never exposes
      passwordHash), `src/app/modules/users/users.enums.ts` (`Role` =
      customer/admin, `TokenPurpose` = email_verification/password_reset), and
      `src/app/modules/users/users.repository.ts` (Knex: `findById`, `findByEmail`
      (case-insensitive via lower()), `create`, `markVerified`, `setPassword`,
      `deactivate` — all returning mapped entities)
- [ ] T018 Create module routes skeleton `src/app/modules/users/users.routes.ts`
      mounting at `/api/auth` and `/api/users`, plus
      `src/app/modules/users/users.errors.ts` with module error codes from the
      contract (AUTH_INVALID_CREDENTIALS, AUTH_EMAIL_ALREADY_USED,
      AUTH_EMAIL_NOT_VERIFIED, AUTH_ACCOUNT_DISABLED, AUTH_TOKEN_REQUIRED,
      AUTH_TOKEN_EXPIRED, AUTH_TOKEN_INVALID, AUTH_PERMISSION_DENIED,
      TOKEN_ALREADY_USED, TOKEN_INVALID_OR_EXPIRED, SESSION_EXPIRED,
      SESSION_REUSE_DETECTED) as typed AppError factories; wire module into
      `src/app/app.ts` and boot from `src/app/server.ts`
- [ ] T019 Implement sessions + auth-tokens repositories:
      `src/app/modules/users/sessions.repository.ts` (`create` (new family),
      `rotate` (same family, new hash/expires/last_used), `findValidByHash`,
      `revokeFamily`, `revokeAllForUser`) and
      `src/app/modules/users/auth-tokens.repository.ts` (`issue` (invalidates
      prior same-purpose tokens for user), `findValidByHashAndPurpose`,
      `consume` — sets `used_at` in the same transaction as the state change)

**Checkpoint**: `npx knex migrate:latest` applies all 3 migrations cleanly on a
fresh `orders` database; app boots; `/api/health` returns 200; typecheck/lint
pass. All stories can now proceed.

---

## Phase 3: User Story 1 — Register a new customer account (P1) — MVP

**Goal**: New customer registers with name/email/password; account created
(pending verification) with UUID id; verification email sent.

**Independent Test**: POST valid payload → 201 + UUID user + verification link
in the log; duplicate email → 409; invalid input → 400 field errors. Deliverable
works without any other story.

### Tests for User Story 1

> Write FIRST, ensure they FAIL before implementation (TDD gate, Principle VII)

- [x] T020 [P] [US1] Unit test password hashing roundtrip + weak-password
      policy rejection in `tests/unit/password.spec.ts` (scrypt verify true/false,
      policy rules from config)
- [x] T021 [P] [US1] Integration test registration success/duplicates/validation
      in `tests/integration/register.spec.ts`: 201 with UUID + `emailVerified:
      false`; same email different case → 409 AUTH_EMAIL_ALREADY_USED; short
      password/bad email/missing name → 400 with `details[]`; `password_hash`
      never in any response

### Implementation for User Story 1

- [x] T022 [US1] Create DTO schemas in `src/app/modules/users/users.dto.ts`:
      registerSchema (name: trimmed non-empty ≤120; email: RFC-style ≤255,
      lower-cased transform; password: min `PASSWORD_MIN_LENGTH` ≥8, ≥1 letter
      +1 digit) — exact constraints quoted from data-model.md
- [x] T023 [US1] Implement mailer adapter in `src/pkg/mailer/mailer.ts`:
      Nodemailer transport selected by `MAIL_TRANSPORT` — `console` logs the
      full message (incl. link) via pino, `smtp` sends via SMTP env config;
      exported `sendVerificationEmail(user, token)` composing the link from
      config base URL
- [x] T024 [US1] Implement `register()` in
      `src/app/modules/users/users.service.ts`: validate via DTO → check
      duplicate email (case-insensitive; race-safe by relying on the DB unique
      index → catch → AUTH_EMAIL_ALREADY_USED) → hashPassword → create user
      (role `customer`, unverified) → issue verification token (raw token only
      in memory/email) → send email → return public user. Also implement
      `password-policy` check helper used by registration AND reset (US5)
- [x] T025 [US1] Implement `POST /api/auth/register` in
      `src/app/modules/users/users.controller.ts` +
      `src/app/modules/users/users.routes.ts` per contract (201/400/409/429);
      log security event `auth.register` (correlationId, userId; never the
      password)
- [x] T026 [US1] Add registration rate limiting using
      `src/lib/http/rate-limiter.ts` (T028): generic window on register route

**Checkpoint**: Quickstart S1 step 1 works end-to-end; US1 tests pass.

---

## Phase 4: User Story 2 — Verify email address (P1)

**Goal**: Single-use time-limited verification link flips account to verified;
expired/used links get clear errors; resend works (rate-limited).

**Independent Test**: Register → verify via token → 200 + `used_at` set; reuse
→ 400 TOKEN_ALREADY_USED; expired → 400 TOKEN_INVALID_OR_EXPIRED.

### Tests for User Story 2

- [x] T027 [P] [US2] Integration test email verification flows in
      `tests/integration/verify-email.spec.ts`: full register→verify→verify-again
      cycle; already-verified resend → 202 with "already verified" semantics
      (no new email); expired token path (fixture with past `expires_at`)

### Implementation for User Story 2

- [x] T028 [P] [US2] Implement in-memory sliding-window rate limiter
      `src/lib/http/rate-limiter.ts`: keyed counters (IP and/or email) with
      window+max from config, throws 429 AUTH_RATE_LIMITED; exports
      `rateLimit({key, max, windowMs})` Express middleware factory; unit test
      in `tests/unit/rate-limiter.spec.ts` (uses injectable clock)
- [x] T029 [US2] Implement `verifyEmail(token)` + `resendVerification(email)` in
      `src/app/modules/users/users.service.ts`: verifyEmail = find valid token
      (hash lookup, purpose, not used, not expired — else
      TOKEN_INVALID_OR_EXPIRED / TOKEN_ALREADY_USED) → transaction:
      markVerified + consume token; resendVerification = always-202 semantics
      (no account-existence leak), rate-limited, only issues when unverified
      (invalidates previous tokens per T019 `issue`)
- [x] T030 [US2] Implement `POST /api/auth/verify-email` and
      `POST /api/auth/resend-verification` in controller + routes per contract
      (200/400 | always 202) with rate limiting on resend

**Checkpoint**: Quickstart S1 steps 1–2 fully pass; unverified login block
lands with US3.

---

## Phase 5: User Story 3 — Login with existing credentials (P1)

**Goal**: Verified+active users log in and receive access JWT + refresh token;
failures are generic; unverified/disabled accounts blocked with specific errors.

**Independent Test**: Correct credentials → 200 with both tokens; wrong
password or unknown email → identical 401; unverified → 403 AUTH_EMAIL_NOT_VERIFIED.

### Tests for User Story 3

- [x] T031 [P] [US3] Integration test login flows in
      `tests/integration/login.spec.ts`: success after verify (both tokens,
      session row created with family_id); wrong password vs unknown email →
      byte-identical 401 envelope; unverified → 403 AUTH_EMAIL_NOT_VERIFIED;
      disabled (is_active=false fixture) → 403 AUTH_ACCOUNT_DISABLED; 6th
      failed attempt within window → 429 AUTH_RATE_LIMITED

### Implementation for User Story 3

- [x] T032 [US3] Implement `login()` in `src/app/modules/users/users.service.ts`:
      findByEmail (lower()) → single generic AUTH_INVALID_CREDENTIALS on
      unknown-email OR bad-password (verify via lib/auth) → block unverified/
      disabled with specific 403s → create session row (refresh token raw +
      hashed per lib/auth/tokens) → signAccessToken(sub, role, sid) → return
      {user, accessToken, refreshToken}
- [x] T033 [US3] Implement `POST /api/auth/login` in controller + routes per
      contract with per-(email+IP) rate limiting; log
      `auth.login.success`/`auth.login.failed` events (no credentials in logs)

**Checkpoint**: Quickstart S1 step 3 + S2 pass; registration→verification→login
journey is complete end-to-end.

---

## Phase 6: User Story 4 — Keep a session alive via refresh (P2)

**Goal**: Valid refresh → new token pair (rotation); replayed old token →
family-wide revocation; unknown/expired → structured 401.

**Independent Test**: refresh → 200 new pair; replay old → 401
SESSION_REUSE_DETECTED and the NEW token also dies (family revoked).

### Tests for User Story 4

- [x] T034 [P] [US4] Integration test refresh flows in
      `tests/integration/refresh.spec.ts`: rotate (old dead, new works); replay
      old after rotation → 401 SESSION_REUSE_DETECTED + new token also rejected
      (401 SESSION_EXPIRED); expired refresh (fixture) → 401 SESSION_EXPIRED;
      `last_used_at`/`expires_at` updated on rotation

### Implementation for User Story 4

- [x] T035 [US4] Implement `refresh(refreshToken)` in
      `src/app/modules/users/users.service.ts`: hash lookup via
      sessions.repository.findValidByHash → branch: hash not found but
      family had a prior rotation (replay) → revokeFamily +
      SESSION_REUSE_DETECTED; invalid/expired → SESSION_EXPIRED; else rotate
      (new raw+hash, bump last_used_at, new access token sign with stored
      user's current role/state re-checked — disabled user ⇒ SESSION_EXPIRED)
- [x] T036 [US4] Implement `POST /api/auth/refresh` in controller + routes per
      contract (200 | 401 SESSION_EXPIRED | 401 SESSION_REUSE_DETECTED); log
      `auth.refresh.rotated` / `auth.refresh.replay_detected` security events

**Checkpoint**: Quickstart S4 passes fully — rotation + replay revocation proven.

---

## Phase 7: User Story 5 — Reset a forgotten password (P2)

**Goal**: Email-requested single-use reset link sets a new password and revokes
all sessions; response never reveals email existence.

**Independent Test**: forgot-password with unregistered email → same 202 as
registered; valid token + new password → 200, old sessions dead, token consumed.

### Tests for User Story 5

- [x] T037 [P] [US5] Integration test password reset flows in
      `tests/integration/reset-password.spec.ts`: registered vs unregistered
      email → identical 202 envelope; full reset → login with new password
      works, old refresh token dead (401), old access token rejected via
      session check; reuse reset token → 400 TOKEN_ALREADY_USED; weak new
      password → 400 with policy details; expired token (fixture) → 400

### Implementation for User Story 5

- [x] T038 [US5] Implement `forgotPassword(email)` +
      `resetPassword(token, newPassword)` in
      `src/app/modules/users/users.service.ts`: forgot = always-202, issue
      reset token only for existing verified accounts (email never leaked);
      reset = valid single-use token (else TOKEN_* errors) → policy-checked
      new password → setPassword + revokeAllForUser + consume token in one
      transaction; reuse mailer for the reset email (add
      `sendPasswordResetEmail(user, token)` in `src/pkg/mailer/mailer.ts`)
- [x] T039 [US5] Implement `POST /api/auth/forgot-password` and
      `POST /api/auth/reset-password` in controller + routes per contract with
      generic rate limiting; log `auth.password_reset.requested/completed`

**Checkpoint**: Quickstart S5 passes; the account-recovery loop is closed.

---

## Phase 8: User Story 6 — Signed-in access control (P2)

**Goal**: Every protected action verifies the access token and re-checks
session/user state; missing/malformed/expired/revoked tokens → structured 401s
before any business logic.

**Independent Test**: `/api/users/me` with valid/missing/garbage/expired/
session-revoked tokens → 200/401 exactly per contract.

### Tests for User Story 6

- [x] T040 [P] [US6] Integration test access-control matrix in
      `tests/integration/access-control.spec.ts`: valid token → 200 with
      caller's public user; no header → 401 AUTH_TOKEN_REQUIRED; garbage → 401
      AUTH_TOKEN_INVALID; expired (short TTL config) → 401 AUTH_TOKEN_EXPIRED;
      valid JWT + revoked session → 401 SESSION_EXPIRED; disabled user → 401

### Implementation for User Story 6

- [x] T041 [US6] Implement `requireAuth` guard in
      `src/lib/auth/guard.ts`: extract Bearer token (missing →
      AUTH_TOKEN_REQUIRED) → verifyAccessToken (expired/invalid → typed 401) →
      re-check session (`sid`) valid + user active (revoked/disabled →
      SESSION_EXPIRED) → attach `{userId, role, sessionId}` to request; export
      typed request augmentation
- [x] T042 [US6] Implement `GET /api/users/me` in controller + routes (guard
      applied) returning the caller's public user per contract

**Checkpoint**: Quickstart S3 steps 1–2 + S4's post-revocation behavior pass.

---

## Phase 9: User Story 7 — Roles & permissions (P2)

**Goal**: Role-based authorization enforced server-side from the verified
token; admin-only surface rejects customers with 403.

**Independent Test**: customer token on `/api/admin/ping` → 403
AUTH_PERMISSION_DENIED; admin token → 200.

### Tests for User Story 7

- [x] T043 [P] [US7] Integration test RBAC in `tests/integration/rbac.spec.ts`:
      admin seed token → 200 { "pong": true }; customer token → 403
      AUTH_PERMISSION_DENIED; unauthenticated → 401 (auth before permissions)

### Implementation for User Story 7

- [x] T044 [P] [US7] Create admin seed script `migrations-seed/seed-admin.ts`
      (run via `npm run seed:admin`): upsert one admin user from
      `ADMIN_EMAIL`/`ADMIN_PASSWORD` env with all auth rules applied (hashed
      password, verified) — the only administrative bootstrap path (spec
      assumption)
- [x] T045 [US7] Implement `requireRole('admin')` guard in
      `src/lib/auth/guard.ts` (composes requireAuth; 403
      AUTH_PERMISSION_DENIED from the token's server-verified role) and protect
      `GET /api/admin/ping` in routes per contract

**Checkpoint**: Quickstart S3 step 3 passes; auth + authorization are complete.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: CI, documentation, and full-spec verification

- [ ] T046 [P] Create CI pipeline `.github/workflows/ci.yml`: on push/PR —
      `npm run lint`, `npm run typecheck`, start Postgres service (or use
      repository-configured service container), apply migrations to a fresh
      test database, run `npm test` (unit + integration); red pipeline = not done
- [ ] T047 [P] Write root `README.md`: what the project is, setup from
      quickstart.md, scripts table, feature/spec links (`specs/`), and a
      "Constitution" pointer to `.specify/memory/constitution.md`
- [ ] T048 Security audit pass across `src/lib` + `src/app/modules/users`: grep
      for secret leakage in logs/errors (passwords/tokens redacted per FR-019,
      SC-006), confirm all auth failures use module error codes (FR set),
      confirm rate limiting covers login/register/resend/forgot (FR-014)
- [ ] T049 Run the full quickstart.md validation S1–S6 manually against `npm
      run dev` and record results in `specs/002-user-authentication/quickstart.md`
      notes; then run `npm test` — all green
- [ ] T050 Final constitution compliance check: modular boundaries (no cross-
      module imports beyond public service interface), migrations apply cleanly
      on a fresh `orders_test`, UUIDs everywhere, backend-only validation
      intact; commit with message `feat(auth): user authentication & access (002)`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (1)** → **Foundational (2)**: foundation BLOCKS every story
- **US1 (3)** depends on Phase 2 (mailer + rate limiter land inside story phases)
- **US2 (4)** depends on US1 (needs a registered user + issued token)
- **US3 (5)** depends on US2 (login requires verified account semantics)
- **US4 (6)** depends on US3 (refresh needs a login-created session)
- **US5 (7)** depends on US3 (revocation needs existing sessions)
- **US6 (8)** depends on US3 (guard re-checks sessions created at login)
- **US7 (9)** depends on US6 (role guard composes the auth guard)
- **Polish (10)** depends on all stories

### Story graph (strict order, matching spec priorities)

```text
Setup → Foundational → US1 → US2 → US3 → {US4, US5, US6} → US7 → Polish
                                  (US4/US5/US6 mutually independent)
```

### Parallel Opportunities within phases

- Phase 2: T006–T008, T009, T011–T013, T016, T019 pairs marked [P]
- Story phases: each story's test task is [P] before its implementation tasks
- US4/US5/US6 can proceed in parallel once US3 lands

---

## Implementation Strategy

### MVP First (US1 only)

1. Complete Phase 1 + Phase 2
2. Implement US1 → validate via `tests/integration/register.spec.ts`
3. Demo: register a user, see the verification link in the dev log

### Incremental Delivery

- US1+US2 → "registration works with verified emails"
- +US3 → "users can sign in" (first full demo-ready milestone)
- +US4/US5/US6 → sessions are safe and recoverable
- +US7 + Polish → admin-ready foundation; CI green; proceed to feature 001
  (catalog), which will consume `requireAuth`/`requireRole` from `lib/auth`

## Notes

- All tasks include exact file paths; commit after each task or logical group
- Every story phase ends at a **Checkpoint** — stop and validate independently
- Tests are written before their implementation tasks and must FAIL first
  (Principle VII TDD gate)
- No task creates anything beyond this feature's needs (no catalog code, no
  unused `lib/` folders) — Principle VIII
