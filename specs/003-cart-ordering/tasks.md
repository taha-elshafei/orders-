# Tasks: Customer Cart & Ordering

**Input**: Design documents from `/specs/003-cart-ordering/`
(plan.md, spec.md, research.md, data-model.md, contracts/ordering-api.md, quickstart.md)

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/ ✅

**Tests**: INCLUDED — the constitution (VII. Test What Matters) and plan.md
mandate service/repository tests against real Postgres, HTTP integration
tests, and web component tests. Write each story's tests FIRST and confirm
they FAIL before implementing (existing TDD convention from 001/002).

**Organization**: Tasks grouped by user story (US1 add-to-cart → US2
review/adjust → US3 place order → US4 order history) so each story ships and
validates independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)
- All paths relative to repo root; web paths prefixed `OrdersWeb/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Minimal wiring this feature needs before any ordering work

- [X] T001 Add the `stripe` npm dependency to the root `package.json` and document the optional `STRIPE_SECRET_KEY` (test key `sk_test_…`) in `.env.example` — card endpoints degrade to a structured 502 `PAYMENT_PROVIDER_ERROR` ("not configured") when absent (research D10)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, entity mappers, errors, DTOs, the catalog public service, the payment adapter, and repository skeleton — everything every story touches

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T002 Create migration `migrations/20261118000001_create_ordering.ts` with the three enums and three tables from data-model.md — enums `order_status` ('placed'), `payment_method` ('cash_on_delivery'|'card'), `payment_state` ('pay_on_delivery'|'paid'); `cart_lines` (`id` uuid PK, `user_id` uuid NOT NULL FK → users **ON DELETE CASCADE**, `dish_id` uuid NOT NULL FK → menu_items **ON DELETE CASCADE**, `quantity` integer NOT NULL **CHECK (quantity >= 1 AND quantity <= 99)**, timestamps, **UNIQUE(user_id, dish_id)**); `orders` (`id` uuid PK, `reference` varchar(32) NOT NULL **UNIQUE**, `user_id` uuid NOT NULL FK → users ON DELETE CASCADE, `restaurant_id` uuid NOT NULL FK → restaurants (default NO ACTION), `restaurant_name` text NOT NULL (snapshot), `status` order_status NOT NULL DEFAULT 'placed', `delivery_address` text NOT NULL, `delivery_phone` varchar(32) NOT NULL, `payment_method` payment_method NOT NULL, `payment_state` payment_state NOT NULL, `payment_reference` varchar(255) NULL **UNIQUE**, `idempotency_key` uuid NULL **UNIQUE**, `total_piastres` integer NOT NULL **CHECK (total_piastres >= 0)**, `placed_at` timestamptz NOT NULL DEFAULT now(), timestamps) with index `idx_orders_user_placed(user_id, placed_at DESC)`; `order_lines` (`id` uuid PK, `order_id` uuid NOT NULL FK → orders **ON DELETE CASCADE**, `dish_id` uuid NOT NULL FK → menu_items, `dish_name` text NOT NULL, `unit_piastres` integer NOT NULL **CHECK (>= 0)**, `quantity` integer NOT NULL **CHECK (1..99)**, `line_total_piastres` integer NOT NULL **CHECK (>= 0)**)
- [X] T003 [P] Create entity mappers + public shapes `src/app/modules/ordering/order.entity.ts` (snake_case rows → camelCase per contracts/ordering-api.md: `CartLine`, `CartSummary`, `Order`, `OrderLine`; `reference`/`paymentState`/`paymentMethod` exposed verbatim; money stays integer piastres)
- [X] T004 [P] Create module errors `src/app/modules/ordering/ordering.errors.ts` as typed `AppError` factories per contracts/ordering-api.md: `CART_RESTAURANT_CONFLICT` (409, details = current restaurant), `DISH_UNAVAILABLE` (409), `CART_LINE_NOT_FOUND` (404), `EMPTY_CART` (409), `RESTAURANT_DEACTIVATED` (409), `ORDER_NOT_FOUND` (404), `PAYMENT_SESSION_NOT_FOUND` (404), `PAYMENT_NOT_COMPLETED` (402), `PAYMENT_PROVIDER_ERROR` (502) (constitution VI)
- [X] T005 [P] Create DTO validation `src/app/modules/ordering/ordering.dto.ts` with zod schemas: `addLineSchema` (`dishId` uuid, `quantity` integer **1–99**, `replaceRestaurant` boolean default false), `setQuantitySchema` (`quantity` **1–99**), `checkoutSchema` (`deliveryAddress` trimmed **5–500 chars**, `deliveryPhone` **7–20 chars** from `+0-9 space()-`, `paymentMethod` enum), `confirmPaymentSchema` (`sessionId` non-empty string), plus UUID path-param + optional `Idempotency-Key` header (uuid) parse helpers
- [X] T006 [P] Create the catalog public service `src/app/modules/catalog/catalog-public.service.ts` (constitution I boundary, research D8): `getOrderableDish(dishId)` + batched `getOrderableDishes(ids)` returning `{ id, name, pricePiastres, isAvailable, restaurant: { id, name, cuisine, isActive } } | null` and `getActiveRestaurant(restaurantId)` — catalog-owned reads ONLY, injected into ordering via its composition root
- [X] T007 [P] Create the payment adapter `src/pkg/payment/payment-provider.ts` (narrow interface + result types: `createCheckoutSession({ userId, restaurantId, totalPiastres, successUrl, cancelUrl })` → `{ sessionId, url }`; `retrieveSession(sessionId)` → `{ paid: boolean, paymentIntentId: string | null }`) and `src/pkg/payment/stripe-provider.ts` implementing it with the Stripe SDK test mode — `currency: 'egp'`, `amount = totalPiastres` (Stripe EGP subunit = piastre, research D2), `metadata: { userId, restaurantId }`, `successUrl` = `APP_BASE_URL + /checkout/return?session_id={CHECKOUT_SESSION_ID}`, `cancelUrl` = `APP_BASE_URL + /cart?payment=cancelled` (constitution III — real API, no mocks in production paths)
- [X] T008 Add the payment config section to `src/lib/config/config.ts` (optional `STRIPE_SECRET_KEY` → `config.payment`) following the existing zod `envSchema` → `AppConfig` mapping pattern
- [X] T009 Create repository skeleton `src/app/modules/ordering/ordering.repository.ts` (Knex instance injection matching `catalog.repository.ts` style) — methods added per story; ordering tables ONLY (constitution I/IV)

**Checkpoint**: `npm run migrate` applies the ordering migration cleanly on the dev DB; entities/errors/dto/provider compile — story implementation can begin

---

## Phase 3: User Story 1 — Add Dishes to a Cart (Priority: P1) 🎯 MVP

**Goal**: A signed-in customer adds an available dish (menu or dish-details page) with a quantity; repeated adds increase the same line; the header badge reflects the count; signed-out visitors are redirected to sign-in

**Independent Test**: sign in → open El Shafei Kitchen's menu → add Koshary Plate twice → badge shows 2, cart shows ONE line `quantity: 2`; unavailable dishes offer no add (FR-001/002)

### Tests for User Story 1

> Write FIRST, confirm FAIL before implementing

- [X] T010 [P] [US1] Repository test `tests/unit/ordering/ordering.repository.spec.ts`: `addLine` upserts (repeated add → one row, quantity summed), **UNIQUE(user_id, dish_id)** enforced, `setQuantity` clamps rejected by DB CHECK (1–99), `listLines` returns added-order lines, `removeLine`/`clearCart` behave; rows only from ordering tables
- [X] T011 [P] [US1] Integration test `tests/integration/ordering/cart.spec.ts`: `GET /api/cart` → 200 (empty cart = `{restaurant: null, lines: [], totalPiastres: 0}`, never 404); `POST /api/cart/lines` → 200 cart per contract; repeated add increments; unknown/inactive-restaurant dish → 404 `DISH_NOT_FOUND`; unavailable dish → 409 `DISH_UNAVAILABLE`; other-restaurant add → 409 `CART_RESTAURANT_CONFLICT` (details name current restaurant) and `replaceRestaurant: true` swaps atomically; `PATCH`/`DELETE` line (+404 `CART_LINE_NOT_FOUND`); `DELETE /api/cart` empties; no token → 401; bad bodies → 400 `VALIDATION_ERROR`

### Implementation for User Story 1

- [X] T012 [US1] Implement repository methods in `ordering.repository.ts`: `addLine` (upsert + transactional replace flow per research D4), `listLines`, `setQuantity`, `removeLine`, `clearCart`
- [X] T013 [US1] Implement cart orchestration in `src/app/modules/ordering/ordering.service.ts`: `getCart` (enrich lines with CURRENT `menu_items` prices via T006 catalog service — never stored, research D5; compute `lineTotalPiastres` + `totalPiastres`), `addToCart` (conflict/unavailable/deactivated mapping to T004 codes), `setQuantity`, `removeLine`, `clearCart` — structured `req.log` on every mutation
- [X] T014 [US1] Implement the cart endpoints in `src/app/modules/ordering/ordering.controller.ts` + `ordering.routes.ts` (`GET /api/cart`, `POST /api/cart/lines`, `PATCH /api/cart/lines/:dishId`, `DELETE /api/cart/lines/:dishId`, `DELETE /api/cart`) — `requireAuth` on everything — and mount the router in `src/app/app.ts`
- [X] T015 [P] [US1] Create web API client `OrdersWeb/src/features/cart/api/cart-api.ts` (`getCart`, `addLine`, `setQuantity`, `removeLine`, `clearCart` via `lib/http` `request()`, typed per contract)
- [X] T016 [P] [US1] Create `OrdersWeb/src/features/cart/cart-context.tsx` (`CartProvider`: `{ count, refresh, reset }` refreshed by every mutating call) and wrap it in `OrdersWeb/src/main.tsx` beside `SessionProvider` (research D9)
- [X] T017 [US1] Add the add-to-cart UI: quantity + "Add to cart" on `OrdersWeb/src/features/catalog/screens/dish-details-screen.tsx`, per-item add button on `restaurant-menu-screen.tsx` (unavailable dishes NOT addable), and the cart badge in the `AppShell` header (`OrdersWeb/src/app/session-guard.tsx`) linking to `/cart`
- [X] T018 [P] [US1] Component tests: additions to `OrdersWeb/src/features/catalog/screens/dish-details-screen.test.tsx` + `restaurant-menu-screen.test.tsx` (add flow refreshes badge, unavailable not addable) and `OrdersWeb/src/app/session-guard.test.tsx` (badge count renders and links `/cart`)

**Checkpoint**: US1 independently functional — dishes collect in a persistent cart with live badge; API tests green

---

## Phase 4: User Story 2 — Review and Adjust the Cart (Priority: P2)

**Goal**: The cart page shows one line per dish with unit price/quantity/line total, the restaurant, and the order total in EGP; quantities adjust in place, lines remove, and the cross-restaurant replace prompt appears on add (FR-003–FR-005)

**Independent Test**: add several dishes → `/cart` shows correct math; change quantity + remove a line → totals recompute; add from the other restaurant → prompt offers replace-or-keep; sign out/in → cart survives (spec US2 scenarios 1–4)

### Tests for User Story 2

> Write FIRST, confirm FAIL before implementing

- [ ] T019 [P] [US2] Component test `OrdersWeb/src/features/cart/screens/cart-screen.test.tsx` (stubbed cart-api): renders lines + restaurant + EGP totals; quantity +/− calls `setQuantity` and recomputes; remove calls `removeLine`; emptied cart shows the friendly empty state with a browse path; cross-restaurant conflict renders the replace-or-keep prompt (replace retries with `replaceRestaurant: true`, keep leaves the cart untouched)

### Implementation for User Story 2

- [ ] T020 [US2] Create `OrdersWeb/src/features/cart/screens/cart-screen.tsx` at route `/cart` in `OrdersWeb/src/app/routes.tsx` (wrapped in `RequireSignedIn`): line rows with qty controls (clamped **1–99**), remove, line + order totals via the shared EGP formatter (`OrdersWeb/src/features/catalog/format-price.ts`), loading/error/empty states
- [ ] T021 [US2] Wire the cross-restaurant replace prompt into the add flow (from T017's buttons on `CART_RESTAURANT_CONFLICT`): keep-or-replace decision, replace retries with `replaceRestaurant: true` (FR-003); keep = no mutation

**Checkpoint**: US1 + US2 functional — a customer can build, inspect, and reshape an order; cart persists across sessions

---

## Phase 5: User Story 3 — Place the Order (Priority: P3)

**Goal**: Checkout with delivery address + phone + payment method (cash on delivery or card via Stripe Checkout test mode); idempotent placement with immutable snapshots; cart empties on success; failed card payments preserve the cart (FR-008–FR-012, FR-015)

**Independent Test**: with a populated cart, complete COD checkout → `ORD-XXXXXXXX` confirmation, empty cart, order in history; card checkout redirects to Stripe's hosted test page and confirming returns a paid order (spec US3 scenarios 1–6)

### Tests for User Story 3

> Write FIRST, confirm FAIL before implementing

- [ ] T022 [P] [US3] Repository test additions to `tests/unit/ordering/ordering.repository.spec.ts`: `createOrderWithLines` (one transaction: order + snapshot lines with `dish_name`/`unit_piastres`/`line_total_piastres`, `restaurant_name` snapshot, `reference` format `ORD-` + 8 unambiguous chars, UNIQUE `reference`/`payment_reference`/`idempotency_key`), `findByIdempotencyKey`, `findByPaymentReference`, `listByUser` (most-recent-first, paged), `findByIdWithLines`
- [ ] T023 [P] [US3] Integration test `tests/integration/ordering/orders-cod.spec.ts`: COD `POST /api/orders` → 201 order per contract (snapshots + server-computed `totalPiastres` from CURRENT prices — mutate the menu price after adding to prove it, research D5) and cart emptied; `Idempotency-Key` replay → SAME order (200); empty cart → 409 `EMPTY_CART`; unavailable line → 409 `DISH_UNAVAILABLE` (details name the line); deactivated restaurant → 409 `RESTAURANT_DEACTIVATED`; invalid address/phone → 400 `VALIDATION_ERROR` with field details
- [ ] T024 [P] [US3] Integration test `tests/integration/ordering/orders-card.spec.ts`: card `POST /api/orders` → **202** `{sessionId, checkoutUrl}` (NO order row yet); `POST /api/orders/payment-confirm` on an unpaid real session → 402 `PAYMENT_NOT_COMPLETED`, unknown session → 404 `PAYMENT_SESSION_NOT_FOUND`, cart preserved throughout (real Stripe test API when `STRIPE_SECRET_KEY` present, graceful skip when absent — research D10)
- [ ] T025 [P] [US3] Service unit tests `tests/unit/ordering/ordering.service.spec.ts` (provider DOUBLED at the `pkg/payment` interface — tests may double the adapter, production code may not): card confirm creates the order ONLY when the provider reports `paid` (payment state/reference recorded, cart cleared), failed/abandoned payment → no order + cart intact, idempotent replay paths (research D1/D7)

### Implementation for User Story 3

- [ ] T026 [US3] Implement order repository methods in `ordering.repository.ts`: `createOrderWithLines` (transaction + snapshots), `listByUser`, `findByIdWithLines`, `findByIdempotencyKey`, `findByPaymentReference`, `clearCart`
- [ ] T027 [US3] Implement checkout orchestration in `ordering.service.ts`: `checkout` (re-validate availability/prices server-side → COD: create order + empty cart in ONE transaction; card: create provider session → 202), `confirmPayment` (retrieve session from Stripe → verify `paid` + metadata match → create order `paymentState: 'paid'` + `paymentReference` + empty cart in one transaction), idempotency via T022 lookups — every branch logged (FR-010/011/012/015)
- [ ] T028 [US3] Implement `POST /api/orders` + `POST /api/orders/payment-confirm` in controller + routes (201 / 202 semantics per contract; `Idempotency-Key` parsed by T005)
- [ ] T029 [US3] Create `OrdersWeb/src/features/cart/screens/checkout-screen.tsx` at route `/checkout` (`RequireSignedIn`): address + phone fields, payment method choice, submit (disabled while in flight, `Idempotency-Key` generated per checkout); COD → navigate to confirmation; card → redirect to `checkoutUrl`; friendly `EMPTY_CART` / `DISH_UNAVAILABLE` / `RESTAURANT_DEACTIVATED` / provider-error states
- [ ] T030 [P] [US3] Create `OrdersWeb/src/features/orders/api/orders-api.ts` + `OrdersWeb/src/features/orders/screens/order-confirmation-screen.tsx` (the `/checkout/return?session_id=…` handler → calls `payment-confirm` → renders the confirmation at `/orders/:id`; cancelled payments land on `/cart?payment=cancelled` with a friendly banner, cart intact)
- [ ] T031 [P] [US3] Component test `OrdersWeb/src/features/cart/screens/checkout-screen.test.tsx` (stubbed apis): field validation errors, COD success → confirmation navigation, card → redirect, blocked-cart states, double-submit fires ONE request

**Checkpoint**: US1–US3 functional — real orders exist (COD + card), carts clear, payments are honest

---

## Phase 6: User Story 4 — See My Orders (Priority: P4)

**Goal**: The customer's private order history — most recent first with reference, restaurant, items, totals, delivery details, payment method/state, status; empty state invites browsing (FR-013)

**Independent Test**: place two orders → `/orders` lists both in order with correct summaries; another customer sees none; unknown/foreign id → friendly not-found (spec US4 scenarios 1–3)

### Tests for User Story 4

> Write FIRST, confirm FAIL before implementing

- [ ] T032 [P] [US4] Integration test `tests/integration/ordering/orders-list.spec.ts`: `GET /api/orders` → own orders only, most-recent-first, `page/pageSize/total` context (clamped per catalog convention); `GET /api/orders/:id` → full shape with lines; another user's order id → 404 `ORDER_NOT_FOUND` (no existence leak)

### Implementation for User Story 4

- [ ] T033 [US4] Implement `listMyOrders` + `getMyOrder` (ownership-enforced) in `ordering.service.ts` + controller + routes (`GET /api/orders`, `GET /api/orders/:id`)
- [ ] T034 [US4] Create `OrdersWeb/src/features/orders/screens/orders-list-screen.tsx` at `/orders` and `order-details-screen.tsx` at `/orders/:id` (both `RequireSignedIn` in `routes.tsx`): summaries with `ORD-` reference, restaurant, total, payment state, status; details reuse the confirmation layout; friendly empty state
- [ ] T035 [P] [US4] Component tests `OrdersWeb/src/features/orders/screens/orders-list-screen.test.tsx` + `order-details-screen.test.tsx`: list rendering/order, empty state, details with snapshots, not-found state

**Checkpoint**: US1–US4 functional — the full loop: browse → cart → checkout → history

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: E2E journey, docs, and the done-gate

- [ ] T036 Create `OrdersWeb/e2e/cart.spec.ts` (Playwright, mirrors `e2e/catalog.spec.ts` setup): signed-in COD journey — add → badge → cart adjust → checkout → confirmation → history; signed-out guard redirect; unavailable-dish block; card leg gated on `STRIPE_SECRET_KEY` presence (research D10)
- [ ] T037 [P] Update root `README.md` API surface: cart + order endpoints, ordering module, `STRIPE_SECRET_KEY` env key, and the Stripe live-mode caveat (research D2)
- [ ] T038 Run `specs/003-cart-ordering/quickstart.md` end-to-end and fix anything it surfaces (manual acceptance of US1–US4)
- [ ] T039 Full green gate + ship: API `npm run lint && npm run typecheck && npm test && npm run build`, web gates in `OrdersWeb/` (`npm.cmd run lint && npm.cmd run typecheck && npm.cmd run test && npm.cmd run build` + `npx.cmd playwright test e2e/cart.spec.ts`), CI green, then `npm run migrate` on Aiven prod + verify the live site

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately
- **Foundational (Phase 2)**: depends on T001 (Stripe dep) — **BLOCKS all user stories**
- **US1 (Phase 3)**: depends on Foundational — first vertical slice (MVP)
- **US2 (Phase 4)**: depends on US1 (consumes its cart endpoints/context)
- **US3 (Phase 5)**: depends on US1+US2 (checkout needs a buildable cart; confirmation page lives with orders)
- **US4 (Phase 6)**: depends on US3 (needs placed orders to list)
- **Polish (Phase 7)**: depends on all stories complete

### User Story Dependencies

- **US1**: Foundational → US1 (no cross-story deps)
- **US2**: US1 (cart api client + context) → US2
- **US3**: US1 + US2 (a full cart) → US3
- **US4**: US3 (orders must exist to be listed) → US4

### Within Each User Story

- Tests written FIRST and confirmed FAILING before implementation (TDD)
- Repository before service, service before controller/routes
- API client + context before screens (web)
- Story checkpoint before the next story starts

### Parallel Opportunities

- Foundational: T003–T007 all `[P]` (independent files) once T002's migration shape is fixed
- US1: T010+T011 tests together; T015+T016 web scaffolding while API lands; T018 after screens
- US3: T022–T025 tests together (different files); T030+T031 while API lands
- US4: T032 test + T035 tests parallel with T033/T034 implementation
- Different stories are sequential here (each consumes the previous) — the parallelism is within phases

---

## Implementation Strategy

### MVP First (US1 Only)

1. Phase 1 + Phase 2 → foundation ready
2. Phase 3 (US1) → a customer can collect a persistent cart with a live badge
3. **STOP and VALIDATE** (checkpoint) — demo the badge journey

### Incremental Delivery

1. US1 → cart collection works → validate
2. US2 → the cart is inspectable/correctable → validate
3. US3 → money moment: COD + card orders placed honestly → validate (MVP for the business)
4. US4 → records + trust → validate
5. Polish → E2E + docs + ship to prod

### Notes

- [P] tasks = different files, no dependencies
- The ordering module NEVER queries `menu_items`/`restaurants` directly — T006's public service is the only bridge (constitution I)
- The client NEVER sends prices/totals — the server recomputes everything (constitution V, research D5)
- Payment doubles live ONLY in tests (T025); production paths hit real Stripe test mode (constitution III)
- Commit after each task or logical group; stop at any checkpoint to validate the story independently
