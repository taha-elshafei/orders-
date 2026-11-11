# Research: User Authentication & Access (002)

**Date**: 2026-11-11 | **Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

Each decision follows the format: Decision → Rationale → Alternatives considered.

## R1. HTTP framework

**Decision**: Express 5 with TypeScript.

**Rationale**: The most familiar and widely documented Node framework; its
middleware model maps 1:1 to our needs (correlation id → auth guard → route →
centralized error middleware). Express 5 is stable and brings modern router
behavior (promise-aware handlers) while staying boring and predictable — right
for a first feature. The centralized error layer (Principle VI) is idiomatic.

**Alternatives considered**:
- *Fastify* — better raw performance and schema-based validation, but its plugin
  encapsulation adds indirection we don't need at this scale, and JSON-Schema
  validation would force a second schema language alongside zod DTOs.
- *NestJS* — a full opinionated framework; its DI/decorator style conflicts with
  the hand-rolled modular-monolith structure the team explicitly wants to learn.

## R2. Database access & migrations

**Decision**: Knex (query builder) + `pg` driver, with Knex migrations.

**Rationale**: Matches the team's reference architecture (`lib/knex` in the
screenshot project). A query builder keeps SQL explicit and learnable — closer to
Postgres than a heavy ORM — while still giving versioned migrations, which
Principle IV requires. TypeScript types come from our own entities, keeping the
repository layer thin and honest.

**Alternatives considered**:
- *Prisma* — great DX but generates its own client and hides SQL; bigger
  conceptual distance from the reference architecture; heavier toolchain.
- *Raw `pg` only* — fine for queries but reinvents migrations/transaction helpers
  that Knex provides for free.

## R3. Password hashing

**Decision**: Node.js built-in `crypto.scrypt` with per-user random salt.

**Rationale**: OWASP-accepted password KDF with **zero dependencies** — decisive
here because this machine has no MSVC build tools, which rules out native modules
(bcrypt/argon2 native builds failed in this environment for other tooling). It is
real, audited-standard crypto shipped with Node itself.

**Alternatives considered**:
- *bcryptjs* — pure JS bcrypt, acceptable, but slower and a dependency where the
  standard library suffices.
- *argon2 native* — the modern best choice in general, but requires native builds
  that cannot run on this machine.

## R4. JWT library

**Decision**: `jose`.

**Rationale**: Actively maintained, TypeScript-first, pure JS (no native builds),
supports the full JWS/JWT standard. We use HS256 with a server secret for this
single-node monolith (symmetric is simplest and safe when the secret never leaves
the server; `.env` only).

**Alternatives considered**:
- *jsonwebtoken* — the classic, but in maintenance mode with older typings.
- *RS256/asymmetric* — unnecessary for a monolith; useful when multiple services
  need to verify tokens independently (possible future amendment).

## R5. DTO validation

**Decision**: zod schemas per endpoint in `users.dto.ts`, parsed in the controller
via a shared `lib/validation` helper that throws a typed 400 `AppError`.

**Rationale**: One schema language gives runtime validation (Principle V) and
static types from the same source; validation lives at the boundary only.

**Alternatives considered**:
- *class-validator* — decorator-based, fits Nest not Express.
- *JSON Schema (TypeBox)* — solid, but a second schema system next to zod.

## R6. Email sending

**Decision**: Nodemailer with a pluggable transport selected by config:
`console` transport in dev (verification/reset links printed to the log), real
SMTP credentials via env when available (free-tier SMTP or a real domain later).

**Rationale**: The spec requires emails to be sent and links to be verifiable;
the console transport satisfies both in dev with zero external accounts and zero
network dependency, while keeping the production path (SMTP env vars) real and
swappable without code changes (Principle III).

**Alternatives considered**:
- *Mailtrap/Ethereal dev inboxes* — nice, but adds an external account dependency
  to the critical path; Ethereal is being sunset by Nodemailer.
- *SendGrid/SES SDKs* — heavier integration than v1 needs; provider-agnostic
  SMTP keeps options open.

## R7. Rate limiting

**Decision**: In-memory sliding-window limiter in `lib` (per key: IP and/or
email), thresholds + windows from config; applied to login, register,
resend-verification, and forgot-password.

**Rationale**: Single-node monolith (Principle VIII) — an in-process counter is
correct and dependency-free; no Redis on this machine. Thresholds are config so
they can be tuned without code changes. Swap to a shared store later only when
the app scales beyond one node.

**Alternatives considered**:
- *express-rate-limit* — fine, but a custom limiter keeps the security-critical
  logic explicit, typed, and testable without middleware magic.
- *Redis-backed limiter* — needs Redis, which we don't have; rejected by YAGNI.

## R8. Session/refresh-token storage

**Decision**: Store refresh tokens as **hashes** (SHA-256 of the token) in a
`sessions` table with a `family_id` for rotation-lineage revocation; access
tokens are stateless JWTs (15 min) verified by signature only.

**Rationale**: Hashing means a DB leak doesn't leak usable sessions; rotation +
`family_id` gives the replay-revocation behavior the spec mandates (FR-011);
stateless access tokens keep per-request checks cheap.

**Alternatives considered**:
- *Stateful access tokens* — a DB hit on every request; unnecessary now.
- *Plaintext refresh tokens* — rejected for obvious security reasons.

## R9. Testing stack

**Decision**: Vitest + supertest; integration tests boot the real app with a
dedicated config (test database `orders_test`), migrations applied fresh before
each suite (truncate between cases).

**Rationale**: Real Postgres tests are mandated (Principle VII); Vitest is fast,
TS-native, zero-config with our build. No Docker needed since Postgres runs as a
local Windows service.

**Alternatives considered**:
- *Jest* — heavier config for ESM/TS; Vitest is the modern default.
- *testcontainers* — requires Docker; not available here.

## R10. Logging & observability

**Decision**: pino (JSON structured logs) with a per-request correlation id
middleware (`x-correlation-id` generated or passed through); `/health` liveness
endpoint; security events logged with context (FR-019) and redaction of secrets.

**Rationale**: One-line JSON logging matches the constitution's observability
principle and future log aggregation; pino is the fastest mainstream option.

**Alternatives considered**:
- *winston* — more config, same result; pino wins on ergonomics/perf.
- *Sentry now* — no deployed environment yet; deferred per constitution
  (TODO(MONITORING_PROVIDER)), revisited at first deployment.

## R11. Dev/build tooling

**Decision**: `tsx watch` for dev server, `tsc` for production build, ESLint
(flat config, typescript-eslint) + strict `tsconfig`. Node's built-in
`crypto.randomUUID()` for all UUIDs.

**Rationale**: Zero native dependencies; strict TS from day one is cheap now and
expensive to retrofit; ESLint feeds the CI gate.

**Alternatives considered**:
- *nodemon + ts-node* — slower and fussier than tsx.
- *ESM vs CJS*: ESM (`"type": "module"`) — the modern standard for new projects.
