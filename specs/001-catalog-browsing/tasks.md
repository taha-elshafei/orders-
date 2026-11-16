# Tasks: Restaurant Catalog & Browsing

**Input**: Design documents from `/specs/001-catalog-browsing/`
(plan.md, spec.md, research.md, data-model.md, contracts/catalog-api.md, quickstart.md)

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/ ✅

**Tests**: INCLUDED — the constitution (VII. Test What Matters) and plan.md
mandate service/repository tests against real Postgres, HTTP integration tests,
and web component tests. Write each story's tests FIRST and confirm they FAIL
before implementing (existing TDD convention from 002).

**Organization**: Tasks grouped by user story (US1 list → US2 menu → US3
search → US4 dish details) so each story ships and validates independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)
- All paths relative to repo root; web paths prefixed `OrdersWeb/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Minimal wiring this feature needs before any catalog work

- [X] T001 Register `seed:catalog` script (`tsx migrations-seed/seed-catalog.ts`) in package.json alongside the existing `seed:admin` entry

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, seed data, entities, errors, and validation — everything every story touches

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T002 Create migration `migrations/<next-sequence>_catalog.ts` with the three tables from data-model.md — `restaurants` (`id` uuid PK, `name` text NOT NULL **UNIQUE**, `cuisine` text NOT NULL, `description` text NOT NULL, `is_active` boolean NOT NULL DEFAULT true, timestamps), `menu_categories` (`id` uuid PK, `restaurant_id` uuid NOT NULL FK → restaurants **ON DELETE CASCADE**, `name` text NOT NULL, `position` integer NOT NULL DEFAULT 0, timestamps, **UNIQUE(restaurant_id, name)**), `menu_items` (`id` uuid PK, `category_id` uuid NOT NULL FK → menu_categories **ON DELETE CASCADE**, `name` text NOT NULL, `description` text NOT NULL, `price_piastres` integer NOT NULL **CHECK (price_piastres >= 0)**, `is_available` boolean NOT NULL DEFAULT true, timestamps) — plus indexes `idx_restaurants_active(is_active)`, `idx_menu_categories_restaurant(restaurant_id)`, `idx_menu_items_category(category_id)`; no search indexes (research R1)
- [X] T003 [P] Create idempotent seed `migrations-seed/seed-catalog.ts`: 2 restaurants (fixed UUIDs, upsert by id) with categories and items incl. at least one `is_available: false` item and one unavailable-priced check; content in English, prices in piastres (research R3/R4); run via T001's script
- [X] T004 [P] Create entity types + row mappers `src/app/modules/catalog/restaurant.entity.ts` and `src/app/modules/catalog/menu-item.entity.ts` (snake_case rows → camelCase API types per contracts/catalog-api.md; `pricePiastres` stays integer)
- [X] T005 [P] Create module errors `src/app/modules/catalog/catalog.errors.ts`: `RESTAURANT_NOT_FOUND` and `DISH_NOT_FOUND` as typed `AppError`s (404) per contracts/catalog-api.md (constitution VI)
- [X] T006 [P] Create DTO validation `src/app/modules/catalog/catalog.dto.ts` with zod schemas: paging params (1-based `page` clamped ≥1; `pageSize` clamped 1–50 **default 20** — clamp, never reject, research R2), search term (optional, trim, ≤100 chars, empty = browse-all), and UUID path-param schemas — exported as reusable parse helpers
- [X] T007 Create repository skeleton `src/app/modules/catalog/catalog.repository.ts` (Knex instance injection matching `users.repository.ts` constructor style) — methods added per story

**Checkpoint**: `npm run migrate && npm run seed:catalog` succeeds on the dev DB; entities/errors/dto compile — story implementation can begin

---

## Phase 3: User Story 1 — Browse Available Restaurants (Priority: P1) 🎯 MVP

**Goal**: Anyone (signed-out included) opens the platform and sees every active restaurant with name, cuisine, description — paged, with deactivated ones hidden

**Independent Test**: open `/` in a browser signed out → both seeded restaurants appear; deactivate one in psql → reload → it disappears (FR-001/002/003)

### Tests for User Story 1

> Write FIRST, confirm FAIL before implementing

- [ ] T008 [P] [US1] Repository test `tests/unit/catalog/catalog.repository.spec.ts`: listRestaurants returns only `is_active` rows ordered by name, correct page/pageSize/total, page beyond last = empty items, pageSize clamped to 20 default / 50 max
- [ ] T009 [P] [US1] Integration test `tests/integration/catalog/restaurants-list.spec.ts`: `GET /api/restaurants` → 200 `{restaurants, page, pageSize, total}` per contract; inactive restaurant absent; `?page=2&pageSize=1` clamps/paginates correctly; anonymous (no auth header)

### Implementation for User Story 1

- [ ] T010 [US1] Implement `listRestaurants(params)` in `src/app/modules/catalog/catalog.repository.ts` (WHERE is_active, ORDER BY name, LIMIT/OFFSET from T006 helpers, COUNT for total)
- [ ] T011 [US1] Implement `CatalogService.listRestaurants` in `src/app/modules/catalog/catalog.service.ts` (pure orchestration; no HTTP knowledge)
- [ ] T012 [US1] Implement `GET /api/restaurants` in `src/app/modules/catalog/catalog.controller.ts` + `catalog.routes.ts` (public route — NO guard) and mount the router in `src/app/app.ts`
- [ ] T013 [P] [US1] Create web API client `OrdersWeb/src/features/catalog/api/catalog-api.ts`: `listRestaurants(page?)` via `lib/http` `request()` (no token — anonymous), typed per contract
- [ ] T014 [US1] Create `OrdersWeb/src/features/catalog/screens/restaurants-list-screen.tsx` and make it the public `/` route in `OrdersWeb/src/app/routes.tsx` (REMOVE the `RequireSignedIn` wrapper from `/`; keep `AppShell` so signed-in users keep their header/session UI); loading/error/empty states
- [ ] T015 [P] [US1] Component test `OrdersWeb/src/features/catalog/screens/restaurants-list-screen.test.tsx` mirroring auth-screen test setup (MemoryRouter + stubbed api): renders cards with name/cuisine/description, empty state, error state

**Checkpoint**: US1 independently functional — browser shows the live catalog list; API tests green

---

## Phase 4: User Story 2 — View a Restaurant's Menu (Priority: P1)

**Goal**: Pick a restaurant → its menu renders grouped by category with name, description, price (piastres→EGP display), availability; unavailable items visible but marked

**Independent Test**: from the list open any restaurant → grouped menu appears; unknown/deactivated id → clear "restaurant not found" state (FR-004/005, FR-008)

### Tests for User Story 2

- [ ] T016 [P] [US2] Repository test (same spec file as T008, new describe): getMenu returns categories ordered by `position, name` with their items ordered by name; unavailable items INCLUDED; restaurant with no items → empty categories array
- [ ] T017 [P] [US2] Integration test `tests/integration/catalog/restaurant-menu.spec.ts`: `GET /api/restaurants/:id/menu` → 200 `{restaurant, categories}` per contract; `GET /api/restaurants/:id` → 200 `{restaurant}`; unknown id → 404 `RESTAURANT_NOT_FOUND`; inactive id → 404 `RESTAURANT_NOT_FOUND`; zero-item restaurant → 200 `categories: []`

### Implementation for User Story 2

- [ ] T018 [US2] Implement `getRestaurantById` and `getMenu(restaurantId)` in `catalog.repository.ts` (two queries: categories by `position, name`; items by `category_id IN (…)` ordered by name — single restaurant-visibility check)
- [ ] T019 [US2] Implement `CatalogService.getRestaurant` + `getRestaurantMenu` in `catalog.service.ts` mapping missing rows → `restaurantNotFound()` (T005)
- [ ] T020 [US2] Implement `GET /api/restaurants/:id` and `GET /api/restaurants/:id/menu` in controller + routes (UUID param validated by T006 schema → 400 `VALIDATION_ERROR` on malformed ids)
- [ ] T021 [US2] Create `OrdersWeb/src/features/catalog/screens/restaurant-menu-screen.tsx` at route `/restaurants/:id` in `routes.tsx`: category groups, EGP price formatting (`pricePiastres / 100`), unavailable badge, "menu is empty" state, not-found state
- [ ] T022 [P] [US2] Component test `OrdersWeb/src/features/catalog/screens/restaurant-menu-screen.test.tsx`: grouped rendering, unavailable marking, empty-menu and not-found states

**Checkpoint**: US1 + US2 functional — full browse→menu journey works signed-out

---

## Phase 5: User Story 3 — Search Restaurants & Dishes (Priority: P2)

**Goal**: Case-insensitive search by restaurant name, cuisine, or dish name; dish matches resolve to their restaurant (with matched dish names); no-match = friendly empty state; empty term = browse-all

**Independent Test**: search `pizza` / a dish name → relevant restaurants return; `zzzzz` → "no results" state; empty search → full list (FR-006–FR-009)

### Tests for User Story 3

- [ ] T023 [P] [US3] Repository test (same spec file, new describe): search matches name/cuisine `ILIKE` case-insensitively; dish-name match resolves to serving restaurant with `matchedDishNames`; results deduplicated (restaurant matching both name and dish appears once, dish names retained); empty/missing term = browse-all; paging applied
- [ ] T024 [P] [US3] Integration test `tests/integration/catalog/search.spec.ts`: `GET /api/search?q=` per contract — case-insensitive matches, `matchedDishNames` only on dish hits, no results → 200 `{restaurants: [], total: 0}`, oversize `q` clamped not rejected, paging context present

### Implementation for User Story 3

- [ ] T025 [US3] Implement `search(term, params)` in `catalog.repository.ts` (R1 `ILIKE` — restaurant name OR cuisine; dish match via `menu_items JOIN menu_categories`; merge + dedupe in SQL or repository layer)
- [ ] T026 [US3] Implement `CatalogService.searchRestaurants` + `GET /api/search` in service/controller/routes (q optional per T006)
- [ ] T027 [US3] Add search box + `?q=` URL state to `OrdersWeb/src/features/catalog/screens/restaurants-list-screen.tsx` (same list screen in search mode — research R6), incl. "no results" state with guidance and `matchedDishNames` chips on cards
- [ ] T028 [P] [US3] Component test additions in `restaurants-list-screen.test.tsx`: searching renders matched cards + dish-name chips; no-results state; empty term restores browse-all

**Checkpoint**: US1–US3 functional — the spec's P1+P2 stories complete

---

## Phase 6: User Story 4 — View Dish Details (Priority: P3)

**Goal**: Open a single dish directly: full details + its parent restaurant, before ordering arrives in a later feature

**Independent Test**: open `/restaurants/:rid/dishes/:iid` → name, description, price, availability, restaurant name render; unknown id → "dish not found" state (FR-005/008)

### Tests for User Story 4

- [ ] T029 [P] [US4] Repository test (same spec file, new describe): dish by id joins through category to restaurant (R7); inactive-restaurant dish behaves as not found
- [ ] T030 [P] [US4] Integration test `tests/integration/catalog/dish-details.spec.ts`: `GET /api/dishes/:id` → 200 `{dish, restaurant}`; unknown id → 404 `DISH_NOT_FOUND`; dish of inactive restaurant → 404 `DISH_NOT_FOUND`; malformed id → 400 `VALIDATION_ERROR`

### Implementation for User Story 4

- [ ] T031 [US4] Implement `getDishById` in `catalog.repository.ts` (JOIN menu_categories JOIN restaurants, restaurant `is_active` filter) + `CatalogService.getDishDetails` mapping to `dishNotFound()` (T005)
- [ ] T032 [US4] Implement `GET /api/dishes/:id` in controller + routes (UUID param validation per T006)
- [ ] T033 [US4] Create `OrdersWeb/src/features/catalog/screens/dish-details-screen.tsx` at route `/restaurants/:id/dishes/:itemId` in `routes.tsx` (full details + restaurant link back to menu; not-found state)
- [ ] T034 [P] [US4] Component test `OrdersWeb/src/features/catalog/screens/dish-details-screen.test.tsx`: full detail rendering + not-found state

**Checkpoint**: all four stories independently functional

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Docs, E2E, and the done-checklist

- [ ] T035 [P] Update root `README.md` API surface table with the five catalog endpoints + seed script row; note browsing is public
- [ ] T036 Add E2E journey `OrdersWeb/e2e/catalog.spec.ts` (Playwright, real browser): signed-out browse → open restaurant → menu renders → search with results + no-results → dish details (mirrors quickstart walkthrough)
- [ ] T037 Run quickstart.md validation end-to-end: fresh-database migration check + seed + manual acceptance walkthrough steps 1–6
- [ ] T038 Deploy production catalog data: after merge, run `npm run seed:catalog` against the Aiven production DB (env via `.env` DB_* values or Railway's variables) so the live site shows restaurants (FR-010); verify on the deployed URL
- [ ] T039 Full green gate: `npm.cmd run lint` + `npm.cmd run typecheck` + `npm.cmd test` (API) + OrdersWeb tests — CI must pass before the feature is done (constitution VII + workflow)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)**: immediate
- **Foundational (T002–T007)**: after T001 (T003 needs its script); **BLOCKS all stories**
- **US1 (T008–T015)**: after Foundational — no story dependencies
- **US2 (T016–T022)**: after Foundational — independent of US1's code (US2's UI is reachable by URL, but its entry point naturally follows US1's list)
- **US3 (T023–T028)**: after Foundational; its UI extends US1's list screen → implement after US1
- **US4 (T029–T034)**: after Foundational — fully independent (own endpoint + own screen)
- **Polish (T035–T039)**: after all desired stories

### Recommended sequence (single developer)

T001 → T002–T007 → US1 complete → US2 complete → US3 complete → US4 complete → Polish

### Parallel Opportunities (marked [P])

- Foundational: T003/T004/T005/T006 after their files exist — all parallel
- Each story's tests (repository + integration + component) are parallel pairs/triples
- US4 is fully parallelizable against US2/US3 once Foundational is done
- Web client tasks (T013) parallel the API tasks of the same story

---

## Implementation Strategy

### MVP First (US1 only)

1. Phase 1 + Phase 2 (foundation)
2. Phase 3 (US1) → **STOP and VALIDATE**: list renders live in the browser, API tests green
3. Deploy/demo — the platform has a front door

### Incremental Delivery

US1 (list) → US2 (menu) → the platform is demoable end-to-end for browsing;
US3 (search) → US4 (details) → polish → production seed (T038) → done gate (T039).

### Notes

- Tests FIRST within each story; confirm FAIL before implementing
- Commit after each task or logical group
- Every story leaves the app fully working — never a broken intermediate state
- Prices stay integer piastres end-to-end; only the web layer formats EGP
- No auth/guard changes: catalog routes are public by design (FR-003)
