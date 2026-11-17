# Quickstart — Customer Cart & Ordering (003)

**Feature**: 003-cart-ordering | **Date**: 2026-11-17

Runnable end-to-end validation for the feature (mirrors the catalog
quickstart's shape). Automated gates: API `npm test` (unit + integration),
web `npm test` + `npx playwright test e2e/cart.spec.ts` — the manual journey
below is the spec's acceptance path (US1→US4).

## Prerequisites

- Local PostgreSQL 18 + `.env` configured (same as other features).
- **Optional but recommended**: `STRIPE_SECRET_KEY=sk_test_…` in `.env`
  (Stripe dashboard → test mode key) — needed for the card steps (9–10);
  every COD step works without it.
- API on `:3000` (`npm run dev` at repo root) and web on `:5173`
  (`npm.cmd run dev` in `OrdersWeb/`).
- A signed-in customer: register via the UI (`/register`) and verify using
  the `VERIFY_LINK` line printed in the API console (console mail transport).

## Steps

1. **Migrate** — `npm run migrate` (repo root). Expect the ordering migration
   to apply cleanly: `cart_lines`, `orders`, `order_lines` exist.
2. **Seed catalog** — `npm run seed:catalog` (idempotent; 2 restaurants /
   12 items).
3. **Add to cart (US1)** — sign in, open
   `/restaurants/11111111-1111-4111-8111-111111111111` (El Shafei Kitchen),
   add **Koshary Plate**. Expect: the header cart badge shows **1**; navigating
   elsewhere and back to `/cart` keeps the line.
4. **Repeated add** — add the same dish again from the menu. Expect the badge
   shows **2** and the cart shows ONE line with `quantity: 2`
   (`lineTotalPiastres` = 11000).
5. **Review & adjust (US2)** — open `/cart`. Increase/decrease the quantity
   (watch line + order totals recompute), then add **Baladi Salad** and remove
   it again. Totals always equal the sum of lines (SC-002).
6. **Cart persists** — sign out and back in (or open `:5173` in another
   browser and sign in). Expect the same cart (FR-005).
7. **One-restaurant rule** — from Trattoria Cairo's menu
   (`/restaurants/22222222-2222-4222-8222-222222222222`) add **Margherita
   Pizza**. Expect the conflict prompt naming El Shafei Kitchen; choose
   **replace** → the cart holds only the pizza; refuse → the cart is
   unchanged (FR-003).
8. **Place a COD order (US3)** — with a valid cart, checkout with address
   `5 Tahrir Square, Cairo`, phone `+201234567890`, method **cash on
   delivery**. Expect: confirmation page with an `ORD-XXXXXXXX` reference and
   the total; the cart badge back to 0; the order listed at
   `/orders` (US4) most-recent-first with all details.
9. **Unavailability guard (SC-003)** — put a dish in the cart, then make it
   unavailable directly in the DB:
   `UPDATE menu_items SET is_available = false WHERE name = 'Koshary Plate';`
   Reopen checkout. Expect checkout blocked, the line flagged, a removal path
   offered; remove it (or re-availability it) and proceed. Reset with
   `is_available = true`.
10. **Card payment (needs the test key)** — checkout with method **card**.
    Expect a redirect to Stripe's hosted **test** page; pay with
    `4242 4242 4242 4242` (any future expiry, any CVC). Expect: return to
    `/checkout/return`, then the confirmation page where the order shows
    **paid** with a payment reference; cart emptied; order in `/orders`.
11. **Abandoned payment** — during a card checkout, close the Stripe page
    (Cancel). Expect: back on `/cart` with a friendly cancelled notice, cart
    INTACT, and no order in `/orders` (FR-015).
12. **Signed-out guard** — sign out and open `/cart` (or `POST` to
    `/api/cart/lines`). Expect a redirect to sign-in (never an error screen).
13. **Not-found friendliness** — `GET /api/orders/00000000-0000-4000-8000-000000000000`
    with a signed-in token → `404 ORDER_NOT_FOUND` envelope; the UI shows the
    friendly state.

## Automated gates

```bash
# API (repo root)
npm run lint && npm run typecheck && npm test && npm run build

# Web (OrdersWeb/)
npm.cmd run lint && npm.cmd run typecheck && npm.cmd run test && npm.cmd run build
npx.cmd playwright test e2e/cart.spec.ts
```

CI (root + web workflows) must be green — a red pipeline means the feature is
not done (constitution, Development Workflow).

## Notes

- Card steps require outbound HTTPS to Stripe; in CI they self-skip without
  `STRIPE_SECRET_KEY` (research.md D10).
- Stripe caveat for live mode: test mode needs any Stripe account; an
  Egyptian-registered live account is a later business decision
  (research.md D2).
