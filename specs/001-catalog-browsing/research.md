# Research: Restaurant Catalog & Browsing

**Feature**: 001-catalog-browsing | **Date**: 2026-11-17

All technical unknowns resolved here. Each entry: Decision → Rationale →
Alternatives considered.

## R1 — Search implementation

**Decision**: Case-insensitive `ILIKE '%term%'` queries in PostgreSQL over
restaurant name, cuisine, and dish name. No full-text search, no pg_trgm/GIN
indexes in v1.

**Rationale**: The catalog starts at 2 restaurants / ~20 dishes (spec Assumptions
+ FR-010). `ILIKE` is a single SQL primitive the Knex query builder expresses
directly, is fully case-insensitive by definition, and returns in milliseconds
at this size. Spec SC-003 (<2s) is met with huge headroom. Full-text and trigram
indexes are scale tools that would violate Principle VIII until the catalog
grows by orders of magnitude.

**Alternatives considered**:
- PostgreSQL full-text search (`tsvector`) — designed for large document corpora;
  overkill now, and its ranking semantics add complexity the spec doesn't ask for.
- pg_trgm + GIN index — the right upgrade path for leading-wildcard fuzzy search
  at thousands of rows; revisit if search becomes a bottleneck (recorded as a
  future note, not implemented now).
- In-memory search in Node — breaks Principle IV (Postgres is the source of
  truth) and duplicates data handling for zero benefit.

## R2 — Pagination contract

**Decision**: 1-based `page` + `pageSize` query parameters; server clamps
`pageSize` to a sensible default of 20 and a hard maximum of 50; `page` less
than 1 is treated as 1, non-numeric/oversized values are clamped (never an
error, per spec edge cases). Every paginated response carries
`{ items, page, pageSize, total }` so clients know where they are (FR-012).
A page beyond the last returns an empty `items` array with correct context.

**Rationale**: Matches every spec edge case (out-of-range page → empty page;
out-of-range size → clamped; empty search term → treated as browse-all). Offset
pagination is trivially correct for a small, admin-managed catalog — cursor
pagination buys nothing here.

**Alternatives considered**:
- Cursor/keyset pagination — needed for very large, high-churn lists; adds
  opaque cursors to a UI that wants "page 3 of 12" clarity.
- Rejecting invalid paging values with 400 — spec edge cases explicitly require
  clamping instead of erroring for size; kept consistent for page too.

## R3 — Seeding the 2 starting restaurants

**Decision**: Idempotent seed script `migrations-seed/seed-catalog.ts`, run via
`npm run seed:catalog`, following the existing `seed:admin` pattern. Migrations
stay schema-only.

**Rationale**: Mirrors the established project convention (schema in versioned
migrations, administrative seed data in `migrations-seed/`). Idempotent upsert
by fixed UUIDs means re-running is always safe (fresh DB, CI, Aiven). CI can
apply migrations + seeds to a clean database and every test environment starts
with a deterministic catalog. Content management UI is explicitly a later
feature, so hand-maintained seed data is correct for now.

**Alternatives considered**:
- Data-insert migration files — mixes schema and content in versioned files;
  editing menu content would require new migrations, which reads wrong for
  content the team will iterate on before any admin UI exists.
- Per-environment manual SQL — violates the versioned-migration spirit and
  forgets itself across environments.

## R4 — Price representation

**Decision**: Prices stored and transported as **integer piasters** (minor
units, 1 EGP = 100 piasters) — `price_piastres integer`, CHECK >= 0. The web
formats them for display ("EGP 55.00").

**Rationale**: Integer math is exact; floats leak rounding errors into money
(Javascript + `numeric` parsing pitfalls), and PostgreSQL `numeric` arrives in
the JS driver as strings that every consumer must re-parse. Minor-unit integers
are the payments-industry standard and make the later ordering/payment feature
(payment totals, Stripe amounts) exact by construction.

**Alternatives considered**:
- `numeric(10,2)` column — precise in Postgres but stringly-typed at the driver
  boundary; pushes formatting/parsing care into every consumer.
- Float EGP — rejected outright: money in floats is a defect waiting to happen.

## R5 — Search result shape

**Decision**: `GET /api/search?q=` returns **restaurants only** — matching by
restaurant name, cuisine, or any dish name (dish matches resolve to the
restaurant serving them, per FR-007), each result optionally carrying
`matchedDishNames: string[]` so the UI can explain *why* the restaurant matched.

**Rationale**: The spec's search story is "matching restaurants; a dish match
shows the restaurant that serves it". Collapsing dish hits to their restaurants
keeps one uniform result type (paginated per FR-012) and a clean UI (restaurant
cards). `matchedDishNames` preserves the "matched by dish" context the story
describes without inventing a second result list.

**Alternatives considered**:
- Two independent result lists (restaurants + dishes) — doubles the pagination
  contract and complicates the UI for zero spec-mandated value; dish *details*
  are reachable via the menu screen and dish-details screen anyway.
- Searching menu categories too — not in the spec; categories are navigational
  structure inside a menu, not search targets.

## R6 — Web screens & routing (OrdersWeb)

**Decision**: The restaurant list becomes the new public `/` (replacing the
signed-in-only placeholder home). New routes: `/restaurants/:id` (menu grouped
by category) and `/restaurants/:id/dishes/:itemId` (dish details). A search box
lives on the list screen and routes to the same list in "search mode"
(`/?q=term`). All three screens are public — no `RequireSignedIn` wrapper — and
reuses the existing `AppShell` (header/session state) so signed-in users keep
their session UI while browsing.

**Rationale**: The spec makes browsing anonymous (FR-003), so gating `/`
behind `RequireSignedIn` (current placeholder) is wrong and gets replaced.
Reusing the auth feature's established patterns (`features/*/api/*-api.ts` over
`lib/http`, screen+test pairing, AppShell) keeps one codebase style and reuses
the session context that already exists.

**Alternatives considered**:
- Keeping a separate signed-in home — two homes for one app is confusion; the
  restaurant list IS the home for everyone (spec Story 1 scenario 3: browse
  while signed out).
- Dedicated `/search` page — search is a view of the list, not a destination;
  `?q=` keeps history/back-button semantics free.

## R7 — Dish → restaurant reference in the data model

**Decision**: `menu_items` references `menu_categories` only; the restaurant
reaches a dish through its category. The dish-details response joins through
the category to include the restaurant (FR-005).

**Rationale**: One foreign key, one source of truth — a second
`restaurant_id` on `menu_items` would be a denormalization the schema doesn't
need at this size and would create a consistency burden (a dish could claim a
different restaurant than its category). The join is a single indexed hop.

**Alternatives considered**:
- Direct `restaurant_id` on `menu_items` + composite FK — enables
  "all dishes of a restaurant" queries without the join, but duplicates truth
  and needs both FKs kept in sync manually.
