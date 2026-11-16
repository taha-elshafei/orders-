# Quickstart: Restaurant Catalog & Browsing

**Feature**: 001-catalog-browsing | **Date**: 2026-11-17

End-to-end validation: from a clean database to browsing in the browser.
Contract details live in [contracts/catalog-api.md](./contracts/catalog-api.md);
schema in [data-model.md](./data-model.md).

## Prerequisites

- PostgreSQL 18 running locally (dev = `orders`, test = `orders_test`; created
  automatically on first migrate if the user has `CREATEDB` rights).
- Dependencies installed (`npm install` in the repo root **and** in `OrdersWeb/`).
- `.env` present from the auth feature setup (no new variables — this feature
  adds none; `APP_BASE_URL`/`CORS_ORIGINS` unchanged).

## Setup (once per database)

```powershell
npm.cmd run migrate          # apply migrations (creates the 3 catalog tables)
npm.cmd run seed:catalog     # idempotent: 2 restaurants + categories + items
```

Re-running either command is always safe (migrations are version-tracked; the
seed upserts fixed rows).

## Run

```powershell
npm.cmd run dev              # API on :3000
# second terminal
cd OrdersWeb; npm.cmd run dev   # web on :5173
```

## API validation (curl / PowerShell)

```powershell
# 1. Restaurant list — expect 200, 2 seeded restaurants, paging context
Invoke-RestMethod "http://localhost:3000/api/restaurants"

# 2. Paging clamp — page 2 at pageSize=1 returns the 2nd restaurant with
#    page=2, pageSize=1, total=2 (never an error)
Invoke-RestMethod "http://localhost:3000/api/restaurants?page=2&pageSize=1"

# 3. Menu — expect categories ordered, items priced in piasters,
#    unavailable items present with isAvailable=false
Invoke-RestMethod "http://localhost:3000/api/restaurants/<ID>/menu"

# 4. Dish details — expect dish + parent restaurant
Invoke-RestMethod "http://localhost:3000/api/dishes/<ID>"

# 5. Search by restaurant name / cuisine / dish name (case-insensitive)
Invoke-RestMethod "http://localhost:3000/api/search?q=el%20shafei"
Invoke-RestMethod "http://localhost:3000/api/search?q=italian"
Invoke-RestMethod "http://localhost:3000/api/search?q=koshary"

# 6. No results — expect 200 + empty array + total=0 (never an error)
Invoke-RestMethod "http://localhost:3000/api/search?q=zzzzz"

# 7. Not found — expect 404 envelope code RESTAURANT_NOT_FOUND / DISH_NOT_FOUND
Invoke-RestMethod "http://localhost:3000/api/restaurants/00000000-0000-0000-0000-000000000000"
```

## Automated tests

```powershell
npm.cmd test                 # API: unit + integration (real orders_test DB)
cd OrdersWeb; npm.cmd run test   # web component tests
cd OrdersWeb; npx playwright test   # E2E incl. the browse → menu → search journey
```

## Manual acceptance walkthrough (the spec's scenarios)

1. **Browse (Story 1)**: open `http://localhost:5173/` signed out → both
   seeded restaurants appear with name, cuisine, description. No sign-in
   required anywhere on this surface.
2. **Menu (Story 2)**: pick a restaurant → menu opens grouped by category;
   each item shows name, description, price (EGP), availability. Unavailable
   items are visibly marked. An empty-menu restaurant (seed one if needed)
   shows the "menu is empty" state.
3. **Search (Story 3)**: type `pizza` → matching restaurants appear regardless
   of case; a dish-name hit shows the restaurant serving it (with matched dish
   names); `zzzzz` shows the friendly "no results" state.
4. **Dish details (Story 4)**: open a dish from the menu → full details incl.
   parent restaurant.
5. **Not-found (edge)**: visit `/restaurants/<random-uuid>` directly → a clear
   "restaurant not found" state — never a blank screen or raw error.
6. **Deactivation (edge, DB-level)**: set `is_active = false` for one
   restaurant via psql, reload the list → it disappears; its direct URL now
   shows the not-found state; flip it back.

## Success criteria check

| Criterion | How this quickstart proves it |
|-----------|-------------------------------|
| SC-001 <30s to any menu | walkthrough steps 1→2 are two clicks |
| SC-002 100% active / 0 inactive visible | steps 1 and 6 |
| SC-003 search <2s | step 3 responses return near-instantly at this size |
| SC-004 first-time find-a-dish ≥90% | walkthrough is self-explanatory, no docs needed |
| SC-005 zero raw errors | steps 5–7 (structured envelopes + friendly UI states) |
