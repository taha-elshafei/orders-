# Implementation Plan: Restaurant Catalog & Browsing

**Branch**: `001-catalog-browsing` | **Date**: 2026-11-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-catalog-browsing/spec.md`

## Summary

Build the platform's front door: customers browse the list of active restaurants,
open any restaurant's menu (items grouped by category, priced and
availability-flagged), search restaurants/dishes by name or cuisine
(case-insensitive), and open a single dish's details — all anonymously, with
pagination everywhere and structured not-found/no-results states. Technically: a
new public `catalog` module in the API (`app/modules/catalog`) on PostgreSQL
(restaurants, menu_categories, menu_items; UUID ids) with versioned Knex
migrations and an idempotent seed for the 2 starting restaurants, plus catalog
browsing screens in OrdersWeb (restaurant list as the new home, restaurant menu,
dish details) wired through the existing `lib/http` client and session shell.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 26 (LTS, installed locally);
web side: TypeScript + React (react-router v7) + Vite + Tailwind v4

**Primary Dependencies**: Express 5 (HTTP framework, fixed by 002's plan), zod
(DTO/validation), Knex + `pg` (queries + versioned migrations), pino (structured
logging); web reuses OrdersWeb's existing `lib/http` fetch wrapper and
`lib/api-error` parsing — no new client libraries

**Storage**: PostgreSQL 18 (`orders` dev / `orders_test` test databases locally;
Aiven in production — connection details unchanged by this feature)

**Testing**: API — Vitest (unit) + supertest integration flows against the real
`orders_test` database; Web — Vitest component tests (jsdom, mirrors the auth
screens' setup); Playwright E2E extended with a browse→menu→search journey

**Target Platform**: Same as 002 — Windows dev now, Linux server (already
deployed on Railway) later; web on Vercel

**Project Type**: Web application (modular-monolith API + SPA in `OrdersWeb/`)

**Performance Goals**: catalog endpoints respond <200ms p95 locally; search
returns relevant results <2s at the current catalog size (SC-003)

**Constraints**: anonymous browsing (public endpoints, no bearer token); pure-JS
dependencies only (no native builds on this machine); single-node monolith (no
Redis/cache — pagination is plain query params); server validates every query
parameter (page, pageSize, search term)

**Scale/Scope**: 2 seeded restaurants, ~5 categories, ~20 menu items; one API
module (`catalog`) + one web feature folder (`features/catalog`). Pagination is
built in from day one but early pages are mostly full.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Modular Monolith First | ✅ Pass | One new `catalog` module with controller/dto/entity/repositories/service/errors/routes/types; the users module is untouched — no cross-module reads (browsing is anonymous) |
| II. Layered Infrastructure | ✅ Pass | No `lib/` additions required: pagination lives inside the catalog module until a second consumer appears (YAGNI); `lib/` and `pkg/` untouched |
| III. Real Integrations, Test-Mode | ✅ Pass | No external services in this feature — nothing to integrate; seed data is real Postgres data, not a mock layer |
| IV. PostgreSQL Is the Source of Truth | ✅ Pass | restaurants/menu_categories/menu_items in Postgres via versioned Knex migrations; seed data via an idempotent seed script (schema stays migration-owned, mirroring `seed:admin`) |
| V. Backend-Only Validation | ✅ Pass | zod schemas validate every query parameter server-side (page/pageSize clamped, search term shape); client-side checks are UX only |
| VI. Centralized, Explicit Errors | ✅ Pass | Module-typed `RESTAURANT_NOT_FOUND` / `DISH_NOT_FOUND` errors rendered by the existing centralized error middleware envelope |
| VII. Test What Matters | ✅ Pass | Repository tests against real Postgres; integration tests cover list/menu/search/details incl. not-found and empty states; web screens get component tests |
| VIII. Simplicity (YAGNI) | ✅ Pass | ILIKE search (no full-text/pg_trgm at 2 restaurants), no caching layer, no admin UI, no item modifiers — all explicitly out of scope |
| IX. Observability & Monitoring | ✅ Pass | Reuses pino structured logs + correlation ids; catalog endpoints add no silent paths |

**Gate result**: PASS — no violations to justify. (Re-checked after Phase 1: PASS.)

## Project Structure

### Documentation (this feature)

```text
specs/001-catalog-browsing/
├── plan.md              # This file
├── research.md          # Phase 0 output — technology decisions
├── data-model.md        # Phase 1 output — entities, tables, indexes
├── quickstart.md        # Phase 1 output — end-to-end validation guide
├── contracts/           # Phase 1 output — HTTP API contract
│   └── catalog-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks) — NOT created here
```

### Source Code (repository root)

```text
src/                              # API (root repo)
├── app/
│   ├── app.ts                    # + mounts the catalog router
│   └── modules/
│       └── catalog/
│           ├── catalog.controller.ts   # query-param validation → service
│           ├── catalog.dto.ts          # zod schemas (paging, search term, ids)
│           ├── restaurant.entity.ts    # Restaurant type + mapping
│           ├── menu-item.entity.ts     # Category/Item types + mapping
│           ├── catalog.repository.ts   # Knex queries (list/paged/search)
│           ├── catalog.service.ts      # orchestration: list, menu, dish, search
│           ├── catalog.errors.ts       # RESTAURANT_NOT_FOUND / DISH_NOT_FOUND
│           └── catalog.routes.ts       # public route wiring (no guards)
└── (lib/, pkg/ unchanged)

migrations/                       # + create_restaurants / menu_categories / menu_items
migrations-seed/
└── seed-catalog.ts               # idempotent seed: 2 restaurants + menus

OrdersWeb/                        # Web (separate repo)
└── src/
    ├── app/routes.tsx            # home = restaurant list (public); new routes
    └── features/catalog/
        ├── api/catalog-api.ts    # typed calls via lib/http request()
        ├── screens/restaurants-list-screen.tsx   # new "/" (public)
        ├── screens/restaurant-menu-screen.tsx    # /restaurants/:id
        ├── screens/dish-details-screen.tsx       # /restaurants/:id/dishes/:itemId
        └── *.test.tsx            # component tests mirroring auth screens

tests/                            # API (root repo)
├── unit/catalog/                 # service + repository logic
└── integration/catalog/          # HTTP flows: list/menu/search/details/not-found
```

**Structure Decision**: Follows the constitution exactly — a new bounded
`catalog` module in the API mirroring the `users` module's shape, zero `lib/`
growth (pagination helper stays module-local until a second consumer exists),
and a new `features/catalog/` folder in OrdersWeb mirroring `features/auth/`.
The web session shell is reused: browsing screens are public, so no
`RequireSignedIn` wrapper — signed-out and signed-in users see the same screens.

## Complexity Tracking

> No constitution violations — table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| (none) | | |
