# Implementation Plan: User Authentication & Access

**Branch**: `002-user-authentication` | **Date**: 2026-11-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-user-authentication/spec.md`

## Summary

Build the platform's authentication foundation: customer registration with email
verification, login issuing a short-lived JWT access token plus a rotating refresh
token, password reset, rate limiting on all auth endpoints, JWT-based access
control with customer/admin roles enforced server-side, and full structured
logging/observability. Technically: a modular-monolith slice — one `users` module
under `app/modules` built on shared infrastructure in `lib/` (config, db, error,
http, logger, auth, validation), with PostgreSQL persistence via Knex migrations.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 26 (LTS, installed locally)

**Primary Dependencies**: Express 5 (HTTP framework), zod (DTO validation),
Knex (query builder + migrations) with the `pg` driver, jose (JWT sign/verify),
Nodemailer (email sending), pino (structured logging)

**Storage**: PostgreSQL 18 (local Windows service; `orders` dev database,
`orders_test` test database)

**Testing**: Vitest (unit + integration) with supertest against the real Express
app; repository tests run against a real PostgreSQL test database

**Target Platform**: Windows/Windows-service dev environment now; Linux server
(deployable) later — no platform-specific runtime code

**Project Type**: Web service (modular monolith backend; no frontend in this repo)

**Performance Goals**: Auth endpoints respond in <200ms p95 on local hardware;
refresh rotation is O(1) per lookup (indexed token hash)

**Constraints**: No native build tools on this machine (no MSVC) → pure-JS or
Node-builtin crypto only; no Docker/Redis — rate limiting is in-memory for the
single-node monolith; secrets via `.env` only

**Scale/Scope**: 2 restaurants / small user base now; one module (`users`) plus
the first set of `lib/` infrastructure. All ids are UUIDs.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Modular Monolith First | ✅ Pass | One `users` module with controller/dto/entity/repository/service/enums/errors/routes/types; cross-module access only via public service interface or events |
| II. Layered Infrastructure | ✅ Pass | `lib/` grows only with what this feature needs: `config`, `db`, `error`, `http`, `logger`, `auth`, `validation`. No `pkg/` yet (no payment/cache/messaging need) |
| III. Real Integrations, Test-Mode | ✅ Pass | Real SMTP via Nodemailer; dev fallback = console/log transport so the flow is fully testable without an external account. Real crypto for hashing/JWT |
| IV. PostgreSQL Is the Source of Truth | ✅ Pass | Users, sessions, and auth tokens live in Postgres via versioned Knex migrations; token hashes stored, never plaintext |
| V. Backend-Only Validation | ✅ Pass | zod DTO schemas validate every request body at the controller boundary; server never trusts client state |
| VI. Centralized, Explicit Errors | ✅ Pass | `lib/error` defines `AppError` + error-code taxonomy; auth errors are module-typed; one centralized Express error middleware renders the error envelope |
| VII. Test What Matters | ✅ Pass | Unit tests for services/password/token logic; integration tests for the full HTTP flows against a real Postgres test DB |
| VIII. Simplicity (YAGNI) | ✅ Pass | No refresh-token store beyond Postgres, no Redis, no message queue; in-memory rate limiter sized for a single node |
| IX. Observability & Monitoring | ✅ Pass | pino structured JSON logs + per-request correlation id + `/health` endpoint; security events logged without secrets |

**Gate result**: PASS — no violations to justify. (Re-checked after Phase 1: PASS.)

## Project Structure

### Documentation (this feature)

```text
specs/002-user-authentication/
├── plan.md              # This file
├── research.md          # Phase 0 output — technology decisions
├── data-model.md        # Phase 1 output — entities, tables, state transitions
├── quickstart.md        # Phase 1 output — end-to-end validation guide
├── contracts/           # Phase 1 output — HTTP API contract
│   └── auth-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks) — NOT created here
```

### Source Code (repository root)

```text
src/
├── app/                          # Application layer (business modules)
│   ├── app.ts                    # Assembles modules into the HTTP app
│   ├── server.ts                 # Bootstrap: config, db, server start
│   └── modules/
│       └── users/
│           ├── users.controller.ts   # Request → DTO validation → service
│           ├── users.dto.ts          # zod schemas (server-side validation)
│           ├── user.entity.ts        # User domain type + mapping
│           ├── users.repository.ts   # Knex queries (users table)
│           ├── users.service.ts      # Business logic (register/login/refresh/…)
│           ├── users.enums.ts        # Role enum, token purpose enum
│           ├── users.errors.ts       # Module error codes (typed AppErrors)
│           ├── users.routes.ts       # Route wiring + guards
│           └── users.types.ts        # Module-internal types
├── lib/                          # Shared infrastructure (only what's used now)
│   ├── auth/                     # JWT issue/verify, password hashing, guards
│   ├── config/                   # Typed env configuration (dotenv)
│   ├── db/                       # Knex instance + migration runner
│   ├── error/                    # AppError base + centralized error middleware
│   ├── http/                     # Server factory + middleware (correlation id)
│   ├── logger/                   # pino structured logger
│   └── validation/               # zod helpers (parse or throw typed 400)
├── pkg/                          # External-service adapters (constitution II)
│   └── mailer/                   # Nodemailer adapter (console transport in dev,
│                                 #   SMTP via env in production)
migrations/                        # Knex migrations (versioned, committed)
tests/
├── unit/                         # Service-level + lib tests
└── integration/                  # HTTP flow tests (supertest + real Postgres)
.github/workflows/ci.yml          # CI pipeline: lint, typecheck, tests, migrations
.env.example                      # Documented env contract (secrets git-ignored)
```

**Structure Decision**: Modular monolith per the constitution — `src/app` holds
business modules; `src/lib` holds shared infrastructure created only for this
feature's real needs. The `pkg/` layer is intentionally absent until a feature
needs payment/cache/messaging adapters. Tests live outside `src/` and use a real
PostgreSQL test database (`orders_test`) with migrations applied fresh.

## Complexity Tracking

> No constitution violations — table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| (none) | | |
