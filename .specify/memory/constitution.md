<!--
SYNC IMPACT REPORT
Version change: 1.1.0 → 1.2.0
Modified sections: Technology Constraints
  - Added: Identifiers principle (UUIDs for every entity id, DB + public APIs)
  - Added: Identity & Access principle (JWT auth: register/login, users, roles,
    permissions, server-side enforcement, lib/auth + users module)
Added sections: (none)
Removed sections: (none)
Follow-up TODOs:
- TODO(HTTP_FRAMEWORK): Express/Fastify decided per-feature in /speckit-plan.
- TODO(MONITORING_PROVIDER): concrete monitoring tool chosen at first deployment.
-->
# Orders Constitution

## Core Principles

### I. Modular Monolith First

The system is a single deployable application composed of strictly bounded modules.
Each module lives under `app/` and contains its own `controller`, `dto`, `entity`,
`repository`, `services`, `enums`, plus its own `errors`, `routes`, and `types` files.
Modules MUST NOT reach into another module's internals (repositories, entities, private
services); cross-module communication happens only through a module's public service
interface or explicit domain events. Extracting a module into a real service later MUST
remain possible without rewriting its internals.

### II. Layered Infrastructure (lib / pkg)

Shared building blocks live outside `app/` and are consumed, never duplicated:
- `lib/` — infrastructure shared by the whole app: `config`, `logger`, `error`, `http`,
  `db` (PostgreSQL), `validation`, and only what current features actively need.
- `pkg/` — external-service adapters the app does not touch directly: `payment`,
  `cache`, `messaging`. Modules MUST depend on `pkg/` through narrow, explicit
  interfaces so the underlying provider can be replaced without touching module code.
`lib/` and `pkg/` grow incrementally: a new piece is added only when a feature needs it,
and every piece added MUST be in real use. No speculative infrastructure.

### III. Real Integrations, Test-Mode Credentials (NON-NEGOTIABLE)

External services (payments, messaging) MUST be integrated with their real, official
APIs from day one, using free sandbox/test credentials. A real code path with test keys
(e.g., Stripe test mode, test card `4242 4242 4242 4242`) is required; throwaway mocks
that get deleted later are forbidden for integration boundaries. Going to production
later MUST require only a credential/config change, not a code rewrite.

### IV. PostgreSQL Is the Source of Truth

PostgreSQL is the single persistent store. All state (restaurants, menus, orders,
payments, refunds, admin data) lives in Postgres with explicit schema migrations.
Schema changes are never applied by hand-editing; they go through versioned migration
files committed with the feature that needs them. One module MUST NOT query another
module's tables directly.

### V. Backend-Only Validation

The backend is the single, authoritative enforcement point: every rule about
acceptable input lives server-side, in DTO validation at controllers. The client
MUST NOT be the defense layer — even if a client validates for UX, the server never
trusts it and re-validates everything. Invalid input is rejected with a structured
error response, never silently coerced. Service internals MUST be able to trust
their inputs because the boundary guaranteed them.

### VI. Centralized, Explicit Errors

Errors are typed, raised deliberately, and handled in one centralized HTTP error
layer. Each module defines its own error codes in its `errors` file; `lib/error`
defines the shared base. Silent swallowing of failures is forbidden — every failure
is either handled deliberately or propagates to the centralized handler. The client
never receives a raw stack trace.

### VII. Test What Matters

Every module's services and repositories MUST have tests before a feature is
considered done. Critical flows — order lifecycle, payment, and refunds — MUST have
automated tests covering success and failure paths. Tests run against a real
PostgreSQL database (local instance), not an in-memory fake, for repository tests.

### VIII. Simplicity (YAGNI)

Build the smallest thing that satisfies the current spec. Two restaurants, simple
admin, free-to-run payments are correct for now — scope grows later via new feature
specs, never via speculative code. Every abstraction must be justified by an actual
current need (this includes what is allowed inside `lib/` and `pkg/`).

### IX. Observability & Monitoring

The system is built to be watched from day one: structured logging (JSON, with
correlation IDs per request) in `lib/logger`, centralized error handling
(Principle VI) so every failure is captured with full context, and a `/health`
endpoint for liveness/readiness checks. A monitoring/error-tracking integration
(e.g., Sentry) is wired in as soon as there is a deployed environment; until then,
structured logs and the health endpoint are the required minimum. Silent failures
are also an observability violation: anything swallowed must be logged.

## Technology Constraints

- **Runtime**: Node.js (current LTS). **Language: TypeScript (confirmed)** — types are
  mandatory across `app/`, `lib/`, and `pkg/`.
- **Identifiers**: every entity identifier is a UUID — used in the database, in
  internal code, and exposed in public APIs. No sequential/auto-increment ids.
- **Identity & Access**: authentication is JWT-based (register, login, token
  issuance/verification), with users, roles, and permissions enforced server-side.
  Auth primitives live in `lib/auth` (+ RBAC) and a users module in `app/`.
- **Database**: PostgreSQL 18 (local Windows service). Access via versioned migrations;
  query/ORM tooling is decided per-feature in `/speckit-plan`.
- **Payments**: Stripe in Test Mode (real API, test keys). Refunds via the same
  provider's refund API.
- **Architecture**: modular monolith as per Principles I–II; no microservices, no
  message broker, no extra stores (Redis etc.) until a spec demands one.
- **HTTP framework**: decided at the plan phase of the first feature, then fixed for
  the whole codebase.
- **Validation**: server-side only (Principle V). Any client/UI must assume the
  server re-validates everything.
- **Observability**: structured logging + correlation IDs + `/health` endpoint from
  the first feature; monitoring provider attached at first deployment.
- **CI/CD**: a pipeline (GitHub Actions or equivalent) is part of the project's
  definition — it must run lint, typecheck, tests (against a real Postgres service),
  and a clean-database migration check on every push. Deployment is added when an
  environment exists; the pipeline structure comes first.
- **Secrets**: API keys and connection strings live in `.env` (git-ignored); never
  committed, never hardcoded.

## Development Workflow

- All work follows Spec-Driven Development: each feature goes through
  `/speckit-specify` → (optional) `/speckit-clarify` → `/speckit-plan` →
  `/speckit-tasks` → (optional) `/speckit-analyze` → `/speckit-implement`.
- Feature branch per feature; the plan and tasks documents are committed before
  implementation starts.
- The CI pipeline MUST pass (lint + typecheck + tests + migrations) before a
  feature is considered done; a red pipeline means the feature is not done.
- A feature is "done" only when its tests pass locally and in CI, its migrations
  apply cleanly on a fresh database, and the manual acceptance steps in its spec
  are verified.
- Refactors that cross module boundaries require an updated spec before code changes.

## Governance

- This constitution supersedes ad-hoc decisions: when a task conflicts with a
  principle, the principle wins unless formally amended.
- Amendments: propose the change in conversation, update this file, and bump the
  version (MAJOR for principle removals/redefinitions, MINOR for new principles or
  materially expanded guidance, PATCH for clarifications).
- Every feature's `/speckit-plan` MUST verify its design against these principles;
  violations must be either fixed or explicitly justified and recorded in the plan.
- Use the feature's spec/plan/tasks documents for runtime development guidance.

**Version**: 1.2.0 | **Ratified**: 2026-11-11 | **Last Amended**: 2026-11-11
