# Orders API

A Talabat-like food-ordering platform backend — modular monolith in
TypeScript (Node + Express 5 + PostgreSQL/Knex), built with
[spec-kit](https://github.com/github/spec-kit) (Spec-Driven Development).

**Current feature:** Customer Cart & Ordering (003) — a persistent server-side
cart (one restaurant at a time, repeated adds merge, live header badge), COD
and Stripe-hosted card checkout with idempotent placement, and the customer's
private order history. Previously: Restaurant Catalog & Browsing (001) —
public, signed-out catalog: active restaurant list with paging, grouped menus
with EGP prices and availability, case-insensitive search, and dish details;
User Authentication & Access (002) — registration with email verification,
JWT login with rotating refresh tokens (replay detection + family-wide
revocation), password reset, signed-in access control, and role-based admin
authorization.

## Setup (once)

```powershell
npm install
Copy-Item .env.example .env   # then fill: DB_*, JWT_SECRET, MAIL_* values
npm run migrate               # apply migrations to `orders` (dev)
npm run dev                   # tsx watch — starts on http://localhost:3000
```

The dev/test databases (`orders`, `orders_test`) are created automatically on
first migrate if the user has `CREATEDB` rights — otherwise create them with
psql. Seed the bootstrap admin with `npm run seed:admin` (reads
`ADMIN_EMAIL`/`ADMIN_PASSWORD` from `.env`).

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start the API with `tsx watch` (hot reload) |
| `npm start` | Run the production build (`dist/`) |
| `npm run build` | Type-check-free `tsc` build to `dist/` |
| `npm test` | Vitest: unit + integration (real `orders_test` database) |
| `npm run lint` | ESLint (typescript-eslint, type-checked) |
| `npm run typecheck` | `tsc --noEmit` across src/tests/migrations/scripts |
| `npm run migrate` | Apply pending migrations (config-driven runner) |
| `npm run migrate:rollback` | Roll back the last migration batch |
| `npm run seed:admin` | Upsert the bootstrap admin from `.env` |
| `npm run seed:catalog` | Upsert the 2 starting restaurants with their menus (idempotent, fixed UUIDs) |

## API surface (001-catalog-browsing — public browsing, NO auth)

All catalog endpoints are read-only and anonymous (FR-003) — no bearer token,
no guard:

- `GET /api/restaurants` — active restaurants, name-ordered, paged
  (`?page=&pageSize=` clamped, default 20)
- `GET /api/restaurants/:id` — one active restaurant
- `GET /api/restaurants/:id/menu` — menu grouped by category (unavailable
  items included and marked)
- `GET /api/search?q=` — case-insensitive search by restaurant name, cuisine,
  or dish name (empty `q` = browse-all; never 404s)
- `GET /api/dishes/:id` — dish details with its parent restaurant

Full request/response contract: [contracts/catalog-api.md](specs/001-catalog-browsing/contracts/catalog-api.md).
Errors always use the uniform envelope `{ "error": { "code", "message", "details" } }`.

## API surface (002 — authentication)

- `POST /api/auth/register` — create account (201) + verification email
- `POST /api/auth/verify-email` / `POST /api/auth/resend-verification`
- `POST /api/auth/login` — access JWT (15m) + rotating refresh token (7d)
- `POST /api/auth/refresh` — rotation; replayed tokens revoke the whole family
- `POST /api/auth/forgot-password` / `POST /api/auth/reset-password`
- `GET /api/users/me` — protected sample (guard re-checks session/user state)
- `GET /api/admin/ping` — admin-only RBAC proof
- `GET /api/health` — liveness (process + database)

Full request/response contract: [contracts/auth-api.md](specs/002-user-authentication/contracts/auth-api.md).
Errors always use the uniform envelope `{ "error": { "code", "message", "details" } }`.

## API surface (003 — cart & ordering, authenticated)

Every endpoint below requires a bearer access token (FR-001). Prices and
totals are ALWAYS computed server-side from current menu prices — the client
only sends ids and quantities.

- `GET /api/cart` — the caller's cart (single restaurant; empty is a valid
  state, never 404)
- `POST /api/cart/lines` — add a dish (`{ dishId, quantity }`); repeats merge
  into one line; a different restaurant triggers `CART_RESTAURANT_CONFLICT`
- `PATCH /api/cart/lines/:dishId` — set a quantity (1–99)
- `DELETE /api/cart/lines/:dishId` — remove a line
- `POST /api/orders` — place the order. `paymentMethod: cash_on_delivery` →
  **201** order (cart emptied in the same transaction); `card` → **202**
  `{ checkout: { sessionId, checkoutUrl } }` (no order yet). Replays of the
  same `Idempotency-Key` return **200** with the same order (FR-011).
  Blocked carts: `EMPTY_CART`, `DISH_UNAVAILABLE` (details name the lines),
  `RESTAURANT_DEACTIVATED`.
- `POST /api/orders/payment-confirm` — `{ sessionId }` from the Stripe return
  URL; the server retrieves the session from Stripe (retrieve-on-return — the
  client can never forge a paid state) → **201** order / **200** replay.
- `GET /api/orders` — the caller's own history, most recent first, paged
  (`?page=&pageSize=` clamped, default 20), summaries without lines
- `GET /api/orders/:id` — one of the caller's orders with its immutable
  snapshot lines; another customer's id is the SAME `404 ORDER_NOT_FOUND`
  as an unknown one (no existence leak)

Full request/response contract: [contracts/ordering-api.md](specs/003-cart-ordering/contracts/ordering-api.md).
Errors always use the uniform envelope `{ "error": { "code", "message", "details" } }`.

### Payments (Stripe)

- `STRIPE_SECRET_KEY` (test mode `sk_test_…`) enables the card leg; without it
  the provider is disabled and `card` checkout answers `PAYMENT_PROVIDER_ERROR`
  (COD keeps working). Card integration tests self-skip without the key (D10).
- The success URL returns to `WEB_BASE_URL/checkout/return?session_id=…`; the
  cancel URL returns to `/cart?payment=cancelled` with the cart intact.
- **Live-mode caveat (research D2):** test mode needs any Stripe account; an
  Egyptian-registered live account (and payout arrangement) is a later
  business decision — do not switch to live keys without it.

## Architecture

```text
src/
├── app/            # composition root + feature modules (modular monolith)
│   └── modules/{users,catalog,ordering}/  # controller, dto, service, repository, errors
├── lib/            # shared infrastructure (no module knowledge)
│   ├── config/  logger/  error/  db/  validation/
│   ├── http/    # server factory (CORS allow-list), error middleware, rate limiter
│   └── auth/    # password (scrypt), jwt (jose), opaque tokens, guards
└── pkg/            # external adapters (mailer console/SMTP/Resend, payment Stripe)
migrations/         # versioned Knex migrations
migrations-seed/    # administrative seeds (seed-admin, seed-catalog)
```

Feature modules may only use each other's public service interfaces; all
shared machinery lives in `lib/` and stays module-agnostic.

## Specs & governance

- Feature specs live in [`specs/`](specs/) — each feature folder holds its
  spec, plan, research, data model, API contract, quickstart, and task list.
- Project principles (modularity, server-side validation, UUID ids, TDD,
  observability, security) are codified in the
  [Constitution](.specify/memory/constitution.md).
