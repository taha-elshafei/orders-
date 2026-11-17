# Feature Specification: Customer Cart & Ordering

**Feature Branch**: `003-cart-ordering`

**Created**: 2026-11-17

**Status**: Draft

**Input**: User description: "Cart & Ordering — the platform's ordering core: customers add dishes from the menus they browse (catalog feature) to a cart, review and adjust it, then place the order for delivery. Dish details (US4 of 001-catalog-browsing) was deliberately built as the floor before this feature."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add dishes to a cart (Priority: P1)

A signed-in customer browsing a restaurant's menu (or a dish's details page) adds a
dish to their cart with a quantity. The customer sees immediate, unambiguous
feedback that the dish is in the cart (cart indicator with the current item count),
and can keep browsing and adding more dishes from the same restaurant.

**Why this priority**: Without capturing a dish selection there is no order — this
is the smallest standalone slice that turns browsing into shopping.

**Independent Test**: Sign in, open a menu, add a dish, observe the cart indicator
increase and persist after leaving the page. Delivers value: a customer can collect
an order over time instead of deciding everything at once.

**Acceptance Scenarios**:

1. **Given** a signed-in customer viewing a menu with an available dish, **When**
   they add that dish with quantity 1, **Then** the cart indicator shows 1 item and
   the dish appears in the cart.
2. **Given** a signed-in customer, **When** they add the same dish again, **Then**
   the quantity of the existing cart line increases (no duplicate lines for the
   same dish from the same restaurant).
3. **Given** a signed-out visitor, **When** they attempt to add a dish to a cart,
   **Then** they are redirected to sign-in (never shown an error screen), and after
   signing in they can complete the add.
4. **Given** a menu with an unavailable dish, **When** the customer views it, **Then**
   add-to-cart is not offered for that dish (it stays browsable with its
   "Unavailable" marking).

---

### User Story 2 - Review and adjust the cart (Priority: P2)

The customer opens their cart and sees one line per dish: dish name, unit price,
quantity (adjustable up/down within limits), line total, the restaurant the dishes
come from, and the order total in EGP. The customer changes quantities, removes
lines, or empties the cart, and every change is reflected immediately and survives
sign-out/sign-in and device changes.

**Why this priority**: A cart the customer cannot inspect or correct produces wrong
orders; reviewing is the step before committing money.

**Independent Test**: Add several dishes, open the cart, change quantities and
remove a line, verify totals recompute and the state survives a fresh sign-in on
another browser. Delivers value: the customer controls exactly what gets ordered.

**Acceptance Scenarios**:

1. **Given** a cart with 3 dish lines, **When** the customer increases a line's
   quantity, **Then** that line's total and the order total recompute immediately.
2. **Given** a cart with a dish line, **When** the customer removes it, **Then** the
   line disappears and totals recompute; an emptied cart shows a friendly empty
   state with a way back to browsing.
3. **Given** a customer with a saved cart, **When** they sign out and sign in again
   (or open the site on another device), **Then** the same cart is still there.
4. **Given** a cart holding dishes from restaurant A, **When** the customer adds a
   dish from restaurant B, **Then** they are told a cart holds one restaurant's
   dishes at a time and are offered to start a new basket (replacing the old one) —
   they can decline and keep restaurant A's cart.

---

### User Story 3 - Place the order (Priority: P3)

The customer checks out from the cart: they provide a delivery address and a phone
number, choose how they will pay (cash on delivery, or card through the payment
provider's test mode), confirm the order, and receive an order
confirmation with an order reference and the total. After placement the cart is
emptied and the order is recorded exactly as confirmed — with each dish's name and
unit price captured at order time.

**Why this priority**: This is the money moment — the feature's reason to exist.
It depends on US1–US2 but is independently demonstrable end-to-end once they exist.

**Independent Test**: With a populated cart, complete checkout with valid delivery
details, see the confirmation with reference and total, verify the cart emptied and
the order appears in history. Delivers value: the platform actually transacts.

**Acceptance Scenarios**:

1. **Given** a valid cart, **When** the customer submits checkout with a delivery
   address, phone number, and payment method, **Then** an order is created with
   status "placed", a confirmation shows the order reference, total, and a
   summary, and the cart is emptied.
2. **Given** checkout with a missing or invalid address/phone, **When** the customer
   submits, **Then** the order is rejected with field-level messages and nothing is
   charged or recorded.
3. **Given** a dish in the cart that has become unavailable since it was added,
   **When** the customer opens checkout or submits, **Then** the order is blocked
   and the affected line is flagged in a friendly way with the option to remove it
   and continue.
4. **Given** a dish in the cart whose menu price changed since it was added,
   **When** the customer reviews checkout, **Then** the cart shows the current menu
   prices and the order is recorded at those prices (the customer never pays a
   stale price).
5. **Given** a restaurant that has been deactivated after dishes were added to a
   cart, **When** the customer tries to check out, **Then** checkout is blocked
   with a friendly explanation and the option to empty the cart.
6. **Given** checkout with the card payment method, **When** the customer completes
   the provider's test-mode payment, **Then** the order is created as paid with a
   payment reference; **When** the payment fails or is abandoned, **Then** no
   order is created, the cart is preserved, and the customer gets a friendly
   retry path.

---

### User Story 4 - See my orders (Priority: P4)

The customer opens an "orders" section and sees their own past orders — most recent
first — each with order reference, restaurant name, the dishes and quantities,
total paid, delivery details, payment method, and current status. Orders belong
only to the customer who placed them.

**Why this priority**: Trust and records: customers need proof and history; it
completes the loop but adds no new ordering capability.

**Independent Test**: Place two orders, open the orders section, verify both appear
in order with correct summaries, and that a different customer's orders never
appear. Delivers value: a receipt the customer can return to.

**Acceptance Scenarios**:

1. **Given** a customer with past orders, **When** they open the orders section,
   **Then** orders are listed most-recent-first with reference, restaurant, items,
   total, and status.
2. **Given** two different customers, **When** each opens the orders section,
   **Then** each sees only their own orders.
3. **Given** a customer with no orders, **When** they open the orders section,
   **Then** a friendly empty state invites them to browse restaurants.

---

### Edge Cases

- What happens when the dish in the cart was removed from the menu entirely?
  The line is flagged at review/checkout as no longer available and can be removed;
  it never blocks the rest of the cart silently.
- What happens when the restaurant is deactivated while dishes sit in a cart?
  Checkout is blocked with a friendly explanation (consistent with the catalog's
  not-found behavior); the customer can empty the cart and browse others.
- What happens when a quantity control is pushed past its limits (below 1, above
  99)? The control clamps at the limit and states the allowed range; the server
  rejects out-of-range values regardless of what the client sends.
- What happens when checkout is submitted twice (double tap / flaky connection)?
  Only one order is created — the second submission is a no-op (the cart is already
  empty and the customer lands on the same confirmation).
- What happens when the cart is empty and the customer reaches checkout directly by
  link? A friendly state explains the cart is empty with a path back to browsing —
  never a raw error.
- What happens when adding a dish whose restaurant was deactivated? Add-to-cart is
  refused with a friendly message (consistent with the catalog behavior).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The cart MUST be available to signed-in customers only; signed-out
  visitors attempting a cart action are redirected to sign-in and can resume the
  action afterwards.
- **FR-002**: The system MUST let a customer add an available dish (from a menu or
  a dish-details page) with a quantity from 1 to 99; repeated adds of the same dish
  increase that line's quantity.
- **FR-003**: The system MUST allow at most one restaurant's dishes in a cart at a
  time; adding from a different restaurant requires an explicit customer decision
  to replace the cart's contents.
- **FR-004**: The cart view MUST show, for each line: dish name, unit price, quantity,
  line total, and — for the cart as a whole — the restaurant and the order total in EGP.
- **FR-005**: The system MUST let the customer change line quantities within the
  1–99 range and remove lines; changes apply immediately and the cart persists per
  customer across sign-outs and devices.
- **FR-006**: The system MUST always compute prices and totals from the dish's
  current menu price at the moment of review/checkout, and MUST NOT trust
  client-supplied prices or totals (server-side enforcement).
- **FR-007**: The system MUST refuse to add unavailable dishes, MUST block checkout
  when any cart line's dish has become unavailable or its restaurant deactivated,
  and MUST surface the affected line(s) with a friendly message and a removal path.
- **FR-008**: Checkout MUST require a delivery address and a phone number, validated
  server-side (address meaningful and bounded in length; phone a valid number
  format); invalid input is rejected with field-level messages, never silently coerced.
- **FR-009**: Checkout MUST let the customer choose a payment method before
  placing the order: cash on delivery, or online card payment integrated with
  the real payment provider in its free test mode (test keys and test cards —
  no simulated/mocked integration); the choice is recorded on the order.
- **FR-010**: Placing an order MUST create a real, retrievable order record
  containing: order reference, customer, restaurant, per-line dish name + unit
  price + quantity captured at order time, order total, delivery details, payment
  method, and status "placed".
- **FR-011**: Placement MUST be idempotent from the customer's perspective — a
  repeated submission must not create a second order.
- **FR-012**: On successful placement the cart MUST be emptied and the customer
  MUST see a confirmation with the order reference and total.
- **FR-013**: The system MUST provide an orders section where a customer sees only
  their own orders, most recent first, each with reference, restaurant, items,
  total, delivery details, payment method, and status; empty state is friendly.
- **FR-014**: All cart/order failures MUST surface as friendly, structured states
  or messages — never raw errors — consistent with the existing catalog behavior.
- **FR-015**: For card payments, an order MUST be created only after the provider
  confirms the test-mode payment; an incomplete or failed payment leaves the cart
  intact with a friendly retry path, and a completed payment is recorded on the
  order (paid state + provider reference). Cash-on-delivery orders start as
  "pay on delivery".

### Key Entities *(include if feature involves data)*

- **Cart**: one per customer; belongs to exactly one restaurant at a time; holds
  cart lines; empty cart may exist or not exist (both mean "nothing to order").
- **Cart Line**: a reference to a dish (same restaurant as the cart) + quantity
  1–99; unit price is always derived from the dish's current menu price, never stored.
- **Order**: placed by exactly one customer from exactly one restaurant; carries a
  unique human-presentable order reference, status (starts at "placed"), delivery
  address, phone, payment method, payment state (paid with provider reference, or
  pay-on-delivery), order total, and placed-at time.
- **Order Line**: an immutable snapshot at order time — dish name, unit price,
  quantity, line total (survives later menu/price changes and dish removal).
- **Customer**: the signed-in user (existing accounts/roles); orders and carts are
  private to them.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A signed-in customer can go from a restaurant menu to a placed order
  in under 2 minutes.
- **SC-002**: Every cart and checkout total equals the sum of its line totals
  (unit price × quantity) with zero discrepancies, and the price shown at checkout
  is always the price recorded on the order.
- **SC-003**: 100% of tested unavailability changes (dish unavailable, dish
  removed, restaurant deactivated) between adding and checkout result in a blocked,
  clearly-explained checkout — never a silent wrong order or a raw error.
- **SC-004**: A placed order appears in the customer's orders section within
  seconds of placement and is unchanged thereafter (snapshot integrity).
- **SC-005**: In observed test sessions, at least 9 out of 10 customers complete
  checkout on their first attempt without help.

## Assumptions

- **Delivery-only, single currency**: orders are for delivery (no pickup) and
  amounts are in EGP, matching the existing catalog pricing display.
- **Signed-in customers only**: no guest checkout in v1 — the platform already has
  accounts, and carts tied to accounts persist across devices.
- **One restaurant per cart**: standard for food delivery; the customer gets an
  explicit replace-or-keep choice when adding from another restaurant.
- **Delivery details are free-text address + phone** (no maps/geo in v1), validated
  server-side for presence and format.
- **v1 order lifecycle ends at "placed"**: restaurant acceptance/preparation/
  delivery statuses and any restaurant-facing order screen are future features;
  this feature records and shows orders but does not fulfill them.
- **Existing catalog behavior is reused**: menus, dish availability, prices in
  integer piastres (displayed as EGP), deactivation semantics, and the public
  catalog screens are the entry points into the cart.
- **Card payments** use the real payment provider's free test mode (test keys +
  test cards) per the project constitution; the concrete integration design
  (checkout flow, confirmation mechanism) is decided at the plan phase. Refunds
  and cancellations are out of scope for v1 (no fulfillment lifecycle yet).
- **Dependency**: requires the catalog feature's data (restaurants, menu items,
  availability) and the existing sign-in/session behavior.
