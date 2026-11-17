# Phase 1 — Data Model: Customer Cart & Ordering

**Feature**: 003-cart-ordering | **Date**: 2026-11-17

One migration (`20261118000001_create_ordering.ts`) creating two native enums
and three tables. Conventions follow the existing migrations: UUID PKs, native
PG enums for closed value sets, `snake_case` columns, `created_at`/`updated_at`
`timestamptz NOT NULL default now()` (no triggers), CHECK constraints via raw
SQL where needed.

## New enums

| Enum | Values | Used by |
|------|--------|---------|
| `order_status` | `'placed'` | `orders.status` — v1 lifecycle ends here (spec assumption; future features extend the enum) |
| `payment_method` | `'cash_on_delivery'`, `'card'` | `orders.payment_method` |
| `payment_state` | `'pay_on_delivery'`, `'paid'` | `orders.payment_state` — v1 creates orders only in these terminal-ish states (FR-015); `'payment_pending'` is deliberately NOT introduced until a flow needs it |

## `cart_lines` — the server-side cart (D3)

| Column | Type | Rules |
|--------|------|-------|
| `id` | uuid PK | |
| `user_id` | uuid NOT NULL | FK → `users(id)` ON DELETE CASCADE |
| `dish_id` | uuid NOT NULL | FK → `menu_items(id)` ON DELETE CASCADE (menu rows are never hard-deleted in v1; cascade is a safe backstop) |
| `quantity` | integer NOT NULL | CHECK `quantity >= 1 AND quantity <= 99` (FR-002) |
| `created_at` / `updated_at` | timestamptz NOT NULL default now() | |

Constraints/indexes:
- `UNIQUE (user_id, dish_id)` — repeated adds become one line (FR-002).
- The unique index also serves "cart by user" reads.

**Invariant** (service-enforced, D4/D5): all of a user's lines belong to one
restaurant; unit prices are NEVER stored here — always derived from
`menu_items.price_piastres` at read time.

## `orders` — placed orders (FR-010)

| Column | Type | Rules |
|--------|------|-------|
| `id` | uuid PK | public identifier (constitution) |
| `reference` | varchar(32) NOT NULL | UNIQUE — `ORD-` + 8 unambiguous chars (D6), display-only |
| `user_id` | uuid NOT NULL | FK → `users(id)` ON DELETE CASCADE; owner (FR-013) |
| `restaurant_id` | uuid NOT NULL | FK → `restaurants(id)` (default NO ACTION — restaurants are deactivated, not deleted) |
| `restaurant_name` | text NOT NULL | snapshot at placement (SC-004) |
| `status` | `order_status` NOT NULL default `'placed'` | |
| `delivery_address` | text NOT NULL | 5–500 chars, zod-validated (FR-008) |
| `delivery_phone` | varchar(32) NOT NULL | 7–20 chars, phone charset (FR-008) |
| `payment_method` | `payment_method` NOT NULL | |
| `payment_state` | `payment_state` NOT NULL | `'paid'` (card, post-confirmation) / `'pay_on_delivery'` (COD) |
| `payment_reference` | varchar(255) NULL | Stripe payment_intent id; **UNIQUE** when present (idempotent confirm, D7) |
| `idempotency_key` | uuid NULL | **UNIQUE** when present; client `Idempotency-Key` (D7) |
| `total_piastres` | integer NOT NULL | CHECK `total_piastres >= 0`; server-computed |
| `placed_at` | timestamptz NOT NULL default now() | |
| `created_at` / `updated_at` | timestamptz NOT NULL default now() | |

Indexes:
- `UNIQUE(reference)`, `UNIQUE(payment_reference)`, `UNIQUE(idempotency_key)`
  (all partial-safe: the nullable ones are plain UNIQUE — Postgres lets NULLs
  repeat).
- `idx_orders_user_placed` on `(user_id, placed_at DESC)` — order history
  (FR-013).

## `order_lines` — immutable snapshot (FR-010, SC-004)

| Column | Type | Rules |
|--------|------|-------|
| `id` | uuid PK | |
| `order_id` | uuid NOT NULL | FK → `orders(id)` ON DELETE CASCADE |
| `dish_id` | uuid NOT NULL | FK → `menu_items(id)` — identity only; the display comes from the snapshot columns |
| `dish_name` | text NOT NULL | snapshot |
| `unit_piastres` | integer NOT NULL | CHECK `>= 0` — snapshot |
| `quantity` | integer NOT NULL | CHECK `1..99` |
| `line_total_piastres` | integer NOT NULL | CHECK `>= 0` = `unit_piastres × quantity` (service-computed) |

Read-only by design: nothing updates order lines after placement.

## State transitions

```text
Cart (per user):        ∅ ──add──▶ lines(restaurant R) ──replace(R')──▶ lines(restaurant R')
                        lines ──qty/delete──▶ lines ──empty──▶ ∅

COD order:              cart ──POST /orders──▶ order{status: placed, payment_state: pay_on_delivery}
                        cart ──emptied in same transaction──▶ ∅

Card order:             cart ──POST /orders──▶ (no order) checkout session 202
                               ──Stripe (test page)──▶ return
                               ──POST /orders/payment-confirm──▶ order{status: placed, payment_state: paid}
                               cart ──emptied in same transaction──▶ ∅
                        failed/abandoned payment ──▶ NO order, cart preserved (FR-015)
```

`status` has no transitions in v1 (ends at `placed`); `payment_state` is set
at creation and never changes in v1.

## Cross-module boundary (constitution I, D8)

The ordering module's repository touches ONLY `cart_lines` / `orders` /
`order_lines`. Everything it needs about the menu comes from the catalog
module's new public service:

```ts
// src/app/modules/catalog/catalog-public.service.ts (injected into ordering)
getOrderableDish(dishId: string): Promise<{
  id, name, pricePiastres, isAvailable,
  restaurant: { id, name, cuisine, isActive },
} | null>          // null = unknown dish
getActiveRestaurant(restaurantId: string): Promise<{ id, name, cuisine } | null>
```

Ordering maps `null`/`isActive: false` to its own error codes — the catalog
stays the only owner of its tables, and either module remains extractable.

## Entity mapping (web-facing shapes)

`src/app/modules/ordering/order.entity.ts` maps rows → camelCase domain types
and public shapes (same pattern as `restaurant.entity.ts`):

- `CartLine` / `CartSummary` (lines + restaurant + total — see
  contracts/ordering-api.md)
- `Order` / `OrderLine` (public order shape with `reference`, `paymentState`, …)
