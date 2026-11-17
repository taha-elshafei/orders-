# Phase 0 — Research: Customer Cart & Ordering

**Feature**: 003-cart-ordering | **Date**: 2026-11-17

Resolves every open question from the plan's Technical Context. All unknowns
were resolvable from the constitution, the existing codebase patterns, or
provider documentation — none required user clarification beyond the payment
model already answered (both COD and card).

---

## D1 — Card payment integration pattern: Stripe Checkout Session + retrieve-on-return

**Decision**: Use **Stripe Checkout Session** (hosted payment page) in test
mode. The API creates a session (`mode: 'payment'`, `currency: 'egp'`,
`amount` = cart total in piastres, `success_url` → web `/checkout/return`,
`cancel_url` → web `/cart`, `metadata` = `{ userId, restaurantId }`). The web
redirects to `session.url`. On return, the frontend calls
`POST /api/orders/payment-confirm` with the `session_id`; the API **retrieves
the session server-to-server** and creates the order only when Stripe reports
`payment_status === 'paid'`.

**Rationale**: Fewest moving parts that still satisfies constitution III (a
real code path with real test keys): no card data touches our servers, no PCI
surface, robust redirect UX. Retrieve-on-return avoids depending on webhooks
in local dev on Windows (no public URL; Stripe CLI friction) — the
confirmation is still fully server-side and can never be forged by the client
because the session is re-fetched from Stripe.

**Alternatives considered**:
- *PaymentIntents + Stripe Elements (custom form)*: more control, but much
  more UI code and a bigger blast radius for v1.
- *Webhook-first confirmation*: the "correct at scale" pattern, but useless
  locally without a public endpoint; deferred as production hardening (add a
  webhook handler + reconcile-on-boot when a deployed webhook URL exists).
- *Mocked payment for dev*: forbidden by constitution III.

**Production-hardening follow-up (recorded, not built now)**: webhook
endpoint + reconciliation job for sessions abandoned after payment.

## D2 — Currency: EGP end-to-end; Stripe subunit = piastre

**Decision**: Charge Stripe with `currency: 'egp'` and
`amount = total_piastres` (Stripe expects the currency's subunit — for EGP
that is exactly the piastre, the same integer the whole platform already
uses). Display stays EGP via the existing `formatPrice`.

**Rationale**: Zero conversion logic anywhere; what the cart shows is what
Stripe charges.

**Alternatives considered**: USD presentation (violates the spec's EGP
assumption); storing decimal money (violates the established integer-piastre
convention).

**Caveat recorded**: Stripe account availability is country-dependent and
Stripe does not directly onboard Egyptian-registered businesses. **Test mode
works with any Stripe account** (that is all v1 needs); going live later may
require a supported-country account or a regional provider — a
provider-swap the `pkg/payment` interface (constitution II) is designed to
absorb. Flagged in the feature's completion notes.

## D3 — Cart shape: `cart_lines` only, no `carts` table

**Decision**: One table `cart_lines(user_id, dish_id, quantity,
UNIQUE(user_id, dish_id))`. "The cart" is the set of a user's lines; the cart's
restaurant is derived from its lines (all lines share one restaurant by
invariant). Empty cart = zero rows (spec explicitly allows this).

**Rationale**: A `carts` row would add an identity we never use (no per-cart
ids in the contract, no guest carts). Line-level uniqueness also gives the
"repeated adds increase quantity" rule a database-level home.

**Alternatives considered**: `carts` + `cart_items` (classic but speculative
identity); localStorage cart (violates cross-device persistence FR and
server-authoritative pricing FR-006).

## D4 — One-restaurant rule and the replace flow

**Decision**: Enforced in the service inside one transaction:
adding a dish from restaurant B when lines from restaurant A exist returns
`409 CART_RESTAURANT_CONFLICT` (with the current restaurant's id/name for the
UI prompt) unless the request explicitly carries `replaceRestaurant: true`,
in which case all existing lines are deleted and the new line inserted
atomically.

**Rationale**: Spec FR-003 requires an explicit customer decision; the
transaction makes "replace" all-or-nothing (no half-cleared carts on error).

**Alternatives considered**: Multi-restaurant baskets (rejected — assumption
documented in the spec); silent auto-replace (violates FR-003).

## D5 — Pricing and availability are always recomputed server-side

**Decision**: Every cart read and every checkout recomputes unit prices from
`menu_items` (via the catalog public service) — the client never sends a
price. Availability and restaurant-active state are re-checked at the same
moments; stale/invalid lines are surfaced (`DISH_UNAVAILABLE`,
`RESTAURANT_DEACTIVATED`) rather than silently dropped.

**Rationale**: Constitution V; spec FR-006/FR-007; guarantees SC-002 (shown
price = recorded price) and SC-003.

**Alternatives considered**: Price snapshots on cart lines (double source of
truth; the order snapshot already covers the need).

## D6 — Order identity: UUID id + human reference `ORD-XXXXXXXX`

**Decision**: `orders.id` is the UUID (constitution: UUIDs everywhere, public
APIs use the UUID). A separate `reference` column (`ORD-` + 8 chars from an
unambiguous alphabet, unique index) is display-only — shown on confirmations
and history.

**Rationale**: Constitution Technology Constraints (UUIDs in APIs) + spec
FR-012 (human-presentable reference). An unambiguous alphabet (no
`0/O/1/I`) keeps phone-read-backs sane.

**Alternatives considered**: Sequential ints (forbidden); UUID as the
display reference (hostile to humans).

## D7 — Idempotent placement (FR-011)

**Decision**: `POST /api/orders` accepts an optional client-generated
`Idempotency-Key` (UUID) header, stored as a unique nullable column. A replay
returns the **same order** (200/201) instead of creating a second one. The
card path is inherently idempotent too: `payment_reference` (the Stripe
session/payment_intent id) is unique, so confirming the same session twice
returns the same order.

**Rationale**: Covers double-tap and flaky-network replays (spec edge case)
with one mechanism; unique indexes make the guarantee database-enforced, not
client-hoped.

**Alternatives considered**: Client-side button disabling only (necessary
for UX, worthless as a guarantee); request-hash idempotency (more machinery
than v1 needs).

## D8 — Cross-module boundary: catalog public service

**Decision**: The ordering module never queries `menu_items`/`restaurants`
directly. The catalog module exposes a narrow public service
(`catalog-public.service.ts`) with exactly the reads ordering needs —
"orderable dish with its restaurant state" and "active restaurant summary".
It is injected through the ordering module's composition root, mirroring how
`users.routes.ts` injects its repo-backed validators.

**Rationale**: Constitution I forbids reaching into another module's
internals; a tiny explicit interface keeps both modules extractable.

**Alternatives considered**: Domain events (no event infra — YAGNI);
duplicating menu reads into the ordering repository (violates I/IV
directly).

## D9 — Web state: `CartProvider` context beside `SessionProvider`

**Decision**: A small `CartProvider` (React context) exposes
`{ count, refresh, clearLocalBadge }`; every mutating cart API call refreshes
it. The `AppShell` header renders a cart badge linking to `/cart`. No new
state library.

**Rationale**: Matches the app's single established context pattern; the
badge is the only truly global cart state.

**Alternatives considered**: Zustand/Redux (unjustified); deriving the badge
per-page (inconsistent UX, more plumbing than a provider).

## D10 — Test strategy against real Stripe

**Decision**: Integration tests for the COD path run always (real Postgres).
Card-path tests create/retrieve **real Stripe test-mode sessions** when
`STRIPE_SECRET_KEY` is present in the environment, and **skip gracefully**
when absent (CI has no Stripe secret; the workflow stays green). Playwright
E2E covers the full COD journey; the card E2E leg runs only when the key is
configured, driving Stripe's hosted test page (`4242 4242 4242 4242`).
Unit tests for the payment provider double the **interface**, not Stripe
itself.

**Rationale**: Constitution III (real integration path exists and is
exercised where credentials exist) + constitution VII (critical flows tested)
+ green CI without third-party secrets.

**Alternatives considered**: Stripe test secrets in CI (secret management
scope-creep for v1); mocking Stripe in integration tests (violates III).

---

## Resolved NEEDS CLARIFICATION items

None remain — the Technical Context had no unresolved markers; the payment
model question (spec FR-009) was answered by the user before planning
(**both** COD and card), and every other gap was closed above with documented
defaults.
