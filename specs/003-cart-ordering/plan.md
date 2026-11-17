# Implementation Plan: Customer Cart & Ordering

**Branch**: `003-cart-ordering` | **Date**: 2026-11-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-cart-ordering/spec.md`

## Summary

Signed-in customers turn browsing into ordering: a server-side cart (one
restaurant at a time) fed from the catalog's menu/dish pages, a review-and-adjust
screen with server-computed EGP totals, checkout with delivery address + phone,
**cash on delivery or Stripe Checkout card payment (real API, test mode)**,
idempotent order placement with immutable line snapshots, and a private order
history. The API grows a new `ordering` module (`cart_lines` / `orders` /
`order_lines` tables) that reads menu data only through a narrow catalog public
service, plus a `pkg/payment` Stripe adapter behind a provider-agnostic
interface. The web app grows cart/checkout/orders screens, a header cart badge,
and the Stripe redirect return flow.

## Technical Context

**Language/Version**: TypeScript (strict) on Node.js 24 (API); TypeScript + React 19 (web)

**Primary Dependencies**: Express 5, Knex, Zod v4 (validation), **Stripe Node SDK (new — test mode)**, React Router 7 (web), Vitest, Supertest, Playwright

**Storage**: PostgreSQL 18 — three new tables via one versioned migration (`cart_lines`, `orders`, `order_lines`)

**Testing**: Vitest (unit + integration against a real local Postgres), Playwright E2E (web, real API)

**Target Platform**: Node server (Railway) + SPA (Vercel); dev on Windows

**Performance Goals**: cart/order reads < 300ms p95 in dev; checkout journey < 2 minutes (SC-001)

**Constraints**: prices/availability always recomputed server-side (constitution V — the client never sends money values); money as integer piastres end-to-end (Stripe's EGP subunit is also the piastre, so amounts pass through unchanged); Stripe calls use test keys only (constitution III); order placement must be idempotent (FR-011)

**Scale/Scope**: seeded 2 restaurants / 12 dishes; ~5 new web screens + header badge; v1 order lifecycle ends at "placed"

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|-----------|--------|----------|
| I. Modular Monolith First | PASS (pre) → **PASS (post)** | New module `src/app/modules/ordering/` owns `cart_lines`/`orders`/`order_lines` exclusively. Menu/restaurant data reaches ordering ONLY through a new narrow catalog public service (`catalog-public.service.ts`) — no cross-module table queries. See data-model.md §Cross-module boundary. |
| II. Layered Infrastructure (lib/pkg) | PASS (pre) → **PASS (post)** | New `src/pkg/payment/` adapter: a narrow `PaymentProvider` interface + Stripe implementation; the ordering module depends on the interface only. No speculative pieces beyond it. |
| III. Real Integrations, Test-Mode Credentials | PASS (pre) → **PASS (post)** | Stripe Node SDK with `STRIPE_SECRET_KEY` (test key `sk_test_…`); real Checkout Session create/retrieve paths; no payment mocks in production code paths (test doubles live only in tests, per existing conventions). |
| IV. PostgreSQL Is the Source of Truth | PASS (pre) → **PASS (post)** | One versioned migration creates all three tables; no hand-edited schema; orders/carts are ordinary Postgres state. |
| V. Backend-Only Validation | PASS (pre) → **PASS (post)** | Zod DTOs via `parseBody` for every body; unit prices/totals ALWAYS recomputed from `menu_items` at read + placement time; out-of-range quantity → structured `VALIDATION_ERROR`. |
| VI. Centralized, Explicit Errors | PASS (pre) → **PASS (post)** | New codes in `ordering.errors.ts` (table in contracts/ordering-api.md) flowing through the existing AppError → error middleware envelope. |
| VII. Test What Matters | PASS (pre) → **PASS (post)** | The critical order lifecycle (COD placement, card confirm-after-payment, unavailable-block, idempotent replay) has real-DB integration tests; repository tests hit real Postgres. |
| VIII. Simplicity (YAGNI) | PASS (pre) → **PASS (post)** | No fulfillment statuses, no webhook infrastructure in v1 (payment confirmed by server-side session retrieve on return — research.md D1), no guest checkout, no geo/addresses, no refunds. |
| IX. Observability & Monitoring | PASS (pre) → **PASS (post)** | `req.log` structured logs on add/update/place/confirm/provider-error with correlation ids; nothing swallowed silently. |

**Post-design re-check: PASS.** One recorded simplification (not a violation):
payment confirmation v1 uses server-side Checkout Session retrieval on the
return trip instead of webhooks — justified in research.md D1 with a
production-hardening follow-up.

## Project Structure

### Documentation (this feature)

```text
specs/003-cart-ordering/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/
│   └── ordering-api.md  # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
# Monorepo: API at root + web app in OrdersWeb/ (as in 001/002)

src/
├── app/
│   ├── app.ts                          # mounts the ordering router under /api (existing composition root)
│   └── modules/
│       ├── catalog/
│       │   └── catalog-public.service.ts  # NEW: narrow public API for other modules (constitution I)
│       └── ordering/                   # NEW module — full layout per module convention
│           ├── ordering.routes.ts      # composition root + wiring (requireAuth on everything)
│           ├── ordering.controller.ts  # thin HTTP boundary
│           ├── ordering.dto.ts         # zod schemas: add/update line, checkout, confirm-payment
│           ├── ordering.service.ts     # cart ops, checkout, placement, confirm orchestration
│           ├── ordering.repository.ts  # the only place cart/order tables are queried
│           ├── ordering.errors.ts      # CART_* / ORDER_* / PAYMENT_* AppError factories
│           └── order.entity.ts         # row → domain mappers + public order shapes
├── pkg/
│   └── payment/                        # NEW (constitution II)
│       ├── payment-provider.ts         # narrow interface + result types
│       └── stripe-provider.ts          # Stripe Checkout Session create/retrieve (test mode)
└── lib/
    └── config/config.ts                # + payment config keys (STRIPE_SECRET_KEY, …)

migrations/
└── 20261118000001_create_ordering.ts   # cart_lines + orders + order_lines (data-model.md)

tests/
├── integration/ordering/               # supertest against the real app + real Postgres
│   ├── cart.spec.ts
│   ├── orders-cod.spec.ts
│   └── orders-card.spec.ts             # real Stripe test API when key present; graceful skip otherwise
├── unit/ordering/                      # repository/service level, real DB (existing convention)
│   ├── ordering.repository.spec.ts
│   └── ordering.service.spec.ts
└── helpers/test-env.ts                 # existing shared helpers

OrdersWeb/
├── src/
│   ├── app/
│   │   ├── routes.tsx                  # + /cart, /orders, /orders/:id, /checkout/return (all RequireSignedIn)
│   │   └── session-guard.tsx           # AppShell header + cart badge (CartProvider count)
│   ├── features/
│   │   ├── cart/                       # NEW: api/cart-api.ts, cart-context.tsx, screens (cart+checkout)
│   │   └── orders/                     # NEW: api/orders-api.ts, screens (orders list, order details/confirmation)
│   └── main.tsx                        # + CartProvider beside SessionProvider
└── e2e/
    └── cart.spec.ts                    # NEW: COD journey end-to-end (+ card flow when key present)
```

**Structure Decision**: Same modular-monolith + feature-folder layout as
001/002 — one new API module (`ordering`) + one new `pkg/payment` adapter; on
the web, two new feature folders (`cart`, `orders`) and a `CartProvider`
context beside `SessionProvider` for the header badge (the app's established
single-context pattern). No new top-level directories beyond `pkg/payment`.

## Complexity Tracking

> No constitution violations to justify. The webhook-less payment confirmation
> is a deliberate v1 simplification under Principle VIII (YAGNI), documented in
> research.md D1 with its production-hardening follow-up.
