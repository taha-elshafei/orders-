# Ordering API Contract

**Feature**: 003-cart-ordering | **Date**: 2026-11-17

Customer cart + order endpoints. **Every endpoint requires a signed-in
customer** (existing JWT guard, Bearer token; roles: any signed-in user —
customers and admins alike may hold a cart). Base URL: `VITE_API_URL` (web) /
`http://localhost:3000` (dev).

## Conventions (inherited from 001/002)

- **Success**: `200` (reads/updates), `201` (order created), `202` (card
  checkout started — order NOT yet created).
- **Errors**: uniform envelope from the centralized error layer —
  `{ "error": { "code": string, "message": string, "details": [{field, message}] | null } }`.
- **Validation**: zod via `parseBody` server-side (constitution V). Bad
  shapes → `400 VALIDATION_ERROR` with field-level details; valid shapes
  that miss data/business rules → `404`/`409` per table below.
- **Correlation id**: every response carries `x-correlation-id`.
- **Idempotency**: `POST /api/orders` and `POST /api/orders/payment-confirm`
  honor `Idempotency-Key: <uuid>` (optional, client-generated, D7) — a replay
  returns the original result instead of creating a duplicate.
- **Money**: integer piastres (`5500` = EGP 55.00) — identical to the catalog
  contract; never decimals, never client-supplied.

## Types

```jsonc
// Cart line as exposed (price ALWAYS current menu price — FR-006)
{
  "dishId": "uuid",
  "name": "Koshary Plate",
  "unitPricePiastres": 5500,
  "quantity": 2,
  "lineTotalPiastres": 11000
}

// Cart summary
{
  "restaurant": { "id": "uuid", "name": "El Shafei Kitchen", "cuisine": "Egyptian" }, // null when cart empty
  "lines": [ /* CartLine, added-order */ ],
  "totalPiastres": 11000
}

// Order (public shape — snapshots, never recomputed)
{
  "id": "uuid",
  "reference": "ORD-K7Q2M4XZ",
  "restaurant": { "id": "uuid", "name": "El Shafei Kitchen" },
  "status": "placed",
  "paymentMethod": "cash_on_delivery",   // | "card"
  "paymentState": "pay_on_delivery",     // | "paid"
  "paymentReference": null,              // Stripe payment_intent id when card+paid
  "deliveryAddress": "12 Talaat Harb St, Downtown, Cairo",
  "deliveryPhone": "+201234567890",
  "totalPiastres": 11000,
  "placedAt": "2026-11-17T10:15:00.000Z",
  "lines": [
    { "dishId": "uuid", "dishName": "Koshary Plate", "unitPricePiastres": 5500,
      "quantity": 2, "lineTotalPiastres": 11000 }
  ]
}
```

---

## `GET /api/cart` — my cart (FR-004)

**200** — always `200` (an empty cart is a valid state, never a 404):

```json
{ "cart": { "restaurant": null, "lines": [], "totalPiastres": 0 } }
```

Lines carry the **current** menu prices; a line whose dish went unavailable
still appears (the UI marks it; checkout will block — FR-007).

---

## `POST /api/cart/lines` — add dish / adjust on add (FR-002, FR-003)

**Body**: `{ "dishId": "uuid", "quantity": 1..99, "replaceRestaurant": false }`
(`replaceRestaurant` optional, default `false`).

**200**
```json
{ "cart": { /* CartSummary */ } }
```

Behavior:
- First line, or same restaurant → line upserted (repeated adds of the same
  dish increase quantity; quantity clamps are NOT done silently — out-of-range
  → `400 VALIDATION_ERROR`).
- Dish from another restaurant with `replaceRestaurant: false` →
  **`409 CART_RESTAURANT_CONFLICT`** (the UI shows the keep/replace prompt):

```json
{ "error": { "code": "CART_RESTAURANT_CONFLICT", "message": "Your cart has dishes from another restaurant.",
  "details": [{ "field": "dishId", "message": "Cart currently holds dishes from El Shafei Kitchen." }] } }
```

- `replaceRestaurant: true` → existing lines deleted + new line inserted in
  one transaction (D4), then `200` with the new cart.
- Unknown dish or dish whose restaurant is inactive → `404 DISH_NOT_FOUND`
  (same semantics as the catalog contract).
- Unavailable dish → **`409 DISH_UNAVAILABLE`** (spec: refused, friendly).

---

## `PATCH /api/cart/lines/:dishId` — set quantity (FR-005)

**Body**: `{ "quantity": 1..99 }` (absolute set, not a delta).

**200** `{ "cart": { /* CartSummary */ } }`

**404** — no such line in this user's cart:
```json
{ "error": { "code": "CART_LINE_NOT_FOUND", "message": "That dish is not in your cart.", "details": null } }
```

---

## `DELETE /api/cart/lines/:dishId` — remove a line (FR-005)

**200** `{ "cart": { /* CartSummary — updated */ } }` · **404** `CART_LINE_NOT_FOUND`

## `DELETE /api/cart` — empty my cart (spec edge cases)

**200** `{ "cart": { "restaurant": null, "lines": [], "totalPiastres": 0 } }`

Used by the UI for the "start over" escape (deactivated restaurant, etc.).

---

## `POST /api/orders` — checkout (FR-008/009/010, US3)

**Headers**: `Idempotency-Key: <uuid>` (optional, D7).
**Body**:
```json
{ "deliveryAddress": "12 Talaat Harb St, Downtown, Cairo",
  "deliveryPhone": "+201234567890",
  "paymentMethod": "cash_on_delivery" }   // | "card"
```
Validation: address 5–500 chars after trim; phone 7–20 chars from
`+0-9 space()-`; `paymentMethod` enum. Prices/availability/restaurant-active
are re-checked server-side at this moment (D5).

### Cash on delivery → **201** (order created now)
```json
{ "order": { /* Order — paymentState: "pay_on_delivery" */ } }
```
The cart is emptied **in the same transaction** (FR-012). A replay with the
same `Idempotency-Key` returns the **same** order (200) — no duplicates
(FR-011).

### Card → **202** (NO order yet — FR-015)
```json
{ "checkout": { "sessionId": "cs_test_…", "checkoutUrl": "https://checkout.stripe.com/c/pay/…" } }
```
The web redirects to `checkoutUrl` (Stripe's hosted test page). The cart is
untouched until the payment confirms.

### Failure modes (both methods)
- Empty cart → **`409 EMPTY_CART`** (friendly state, never a raw error).
- Any line unavailable / dish removed → **`409 DISH_UNAVAILABLE`** with
  `details` naming the offending line(s) — the UI flags them and offers
  removal (FR-007).
- Restaurant deactivated → **`409 RESTAURANT_DEACTIVATED`**.
- Stripe unreachable/failed → **`502 PAYMENT_PROVIDER_ERROR`** (structured;
  logged with correlation id; cart preserved).

---

## `POST /api/orders/payment-confirm` — finish a card checkout (FR-015, D1)

**Body**: `{ "sessionId": "cs_test_…" }` (the id returned by checkout, also
arriving back on the return URL).

The API retrieves the Checkout Session **from Stripe** (server-to-server —
the client can never forge this), verifies `payment_status === 'paid'` and
that the session's metadata matches the caller, then — in one transaction —
creates the order (`paymentState: "paid"`, `paymentReference` = payment
intent id) and empties the cart.

**201** `{ "order": { /* Order — paymentState: "paid" */ } }`

- Already-confirmed session → the **same** order again (unique
  `payment_reference`) — idempotent (FR-011).
- Session unpaid/abandoned → **`402 PAYMENT_NOT_COMPLETED`** (friendly retry;
  cart preserved).
- Unknown session → **`404 PAYMENT_SESSION_NOT_FOUND`**.
- Stripe failure → **`502 PAYMENT_PROVIDER_ERROR`**.

---

## `GET /api/orders` — my order history (FR-013, US4)

**Query**: `page`, `pageSize` (clamped 1–50, default 20 — catalog convention).

**200**
```json
{ "orders": [ /* Order summaries, most recent first */ ],
  "page": 1, "pageSize": 20, "total": 2 }
```
Summary = Order without `lines` (keep the list light). Only the caller's own
orders, ever.

## `GET /api/orders/:id` — one of my orders (US4)

**200** `{ "order": { /* Order with lines */ } }`

**404** — unknown id **or another customer's order** (no existence leak):
```json
{ "error": { "code": "ORDER_NOT_FOUND", "message": "Order not found.", "details": null } }
```

---

## Error codes introduced by this feature

| Code | HTTP | When |
|------|------|------|
| `CART_RESTAURANT_CONFLICT` | 409 | adding a dish from another restaurant without `replaceRestaurant` |
| `DISH_UNAVAILABLE` | 409 | adding an unavailable dish; checkout with an unavailable/removed line |
| `CART_LINE_NOT_FOUND` | 404 | patch/delete of a dish not in the caller's cart |
| `EMPTY_CART` | 409 | checkout with no lines |
| `RESTAURANT_DEACTIVATED` | 409 | checkout (or add) blocked — restaurant no longer active |
| `ORDER_NOT_FOUND` | 404 | unknown order id or another customer's order |
| `PAYMENT_SESSION_NOT_FOUND` | 404 | confirm with an unknown/expired Stripe session id |
| `PAYMENT_NOT_COMPLETED` | 402 | confirm on a session Stripe does not report as paid |
| `PAYMENT_PROVIDER_ERROR` | 502 | Stripe call failed (logged; user asked to retry) |
| `VALIDATION_ERROR` | 400 | (shared) malformed bodies/params — reused |

Existing guard semantics are reused for missing/expired tokens (401 envelope
from `lib/auth/guard.ts`); nothing new there.
