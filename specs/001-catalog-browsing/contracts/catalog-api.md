# Catalog API Contract

**Feature**: 001-catalog-browsing | **Date**: 2026-11-17

Public, read-only, anonymous browsing endpoints. No authentication required;
no request bodies anywhere — everything is `GET` with query/path parameters.
Base URL: `VITE_API_URL` (web) / `http://localhost:3000` (dev).

## Conventions (inherited from 002)

- **Success**: `200` with a JSON body shaped per endpoint below.
- **Errors**: uniform envelope from the centralized error layer —
  `{ "error": { "code": string, "message": string, "details": unknown | null } }`.
- **Validation**: all query parameters validated/clamped server-side
  (constitution V). Invalid *shapes* (e.g. `id` that is not a UUID) →
  `400 VALIDATION_ERROR`; valid shapes that miss data → `404 NOT_FOUND`;
  over-range paging values are clamped, never rejected.
- **Correlation id**: every response carries `x-correlation-id` (existing middleware).
- **Pagination** (FR-012, R2): `page` (1-based, clamped to >= 1) and `pageSize`
  (clamped to 1–50, default 20). Responses include `page`, `pageSize`, `total`.
  A page beyond the last returns an empty list with correct context.

## Types

```jsonc
// Restaurant as exposed publicly
{
  "id": "uuid",
  "name": "El Shafei Kitchen",
  "cuisine": "Egyptian",
  "description": "Homestyle Egyptian plates from local kitchens."
}

// Menu item as exposed publicly (prices are piasters: 5500 = EGP 55.00)
{
  "id": "uuid",
  "categoryId": "uuid",
  "name": "Koshary Plate",
  "description": "Rice, lentils, pasta, crispy onions, tomato sauce.",
  "pricePiastres": 5500,
  "isAvailable": true
}

// Menu category with its items (menu screen payload)
{
  "id": "uuid",
  "name": "Main Dishes",
  "items": [ /* MenuItem */ ]
}
```

---

## `GET /api/restaurants` — list active restaurants (FR-001, FR-002)

**Query**: `page`, `pageSize` (optional, clamped per conventions).

**200**
```json
{
  "restaurants": [ /* Restaurant, ordered by name */ ],
  "page": 1,
  "pageSize": 20,
  "total": 2
}
```
Deactivated restaurants never appear (FR-002). Empty catalog → empty array with
`total: 0` (browsable, not an error).

---

## `GET /api/restaurants/:id` — one active restaurant

**200**
```json
{ "restaurant": { /* Restaurant */ } }
```

**404** — unknown id, or known id that is inactive (spec edge case: deactivated
while viewing):
```json
{ "error": { "code": "RESTAURANT_NOT_FOUND", "message": "Restaurant not found.", "details": null } }
```

---

## `GET /api/restaurants/:id/menu` — grouped menu (FR-004, FR-005)

Categories ordered by `position`, items ordered by name. Items marked
unavailable are **included** with `isAvailable: false` (UI marks them; FR-005).

**200**
```json
{
  "restaurant": { /* Restaurant */ },
  "categories": [ /* MenuCategory with items */ ]
}
```

- Unknown/inactive restaurant → `404 RESTAURANT_NOT_FOUND` (as above).
- Restaurant with zero items → `200` with `"categories": []` — the UI renders
  the "menu is empty" state (spec edge case, not an error).

---

## `GET /api/dishes/:id` — dish details (FR-005)

Joins through the category to include the parent restaurant (R7).

**200**
```json
{
  "dish": { /* MenuItem */ },
  "restaurant": { /* Restaurant — id, name, cuisine */ }
}
```

**404**
```json
{ "error": { "code": "DISH_NOT_FOUND", "message": "Dish not found.", "details": null } }
```
(A dish whose restaurant is inactive is also `DISH_NOT_FOUND` — browsing
surfaces never expose deactivated restaurants, FR-002.)

---

## `GET /api/search?q=term` — search restaurants & dishes (FR-006–FR-009)

**Query**:
- `q` — search term; **empty/missing is "browse all"** and behaves like the
  restaurant list (spec edge case), not an error. Shape limit: 1–100 characters
  after trimming; oversized input is clamped (not rejected).
- `page`, `pageSize` — as everywhere (paginated per FR-012).

**Matching** (case-insensitive `ILIKE`, R1): restaurant name OR cuisine match →
restaurant result; any dish-name match → **the restaurant serving that dish**
(R5), with the matched dish names surfaced for the UI:

**200**
```json
{
  "restaurants": [
    {
      /* Restaurant */
      "matchedDishNames": ["Koshary Plate"]  // present only when matched via dish
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1
}
```
Results deduplicate (a restaurant matching by both name and dish appears once,
with `matchedDishNames` included), ordered by name. No matches → `200` with an
empty array + `total: 0`; the UI shows the friendly "no results" state
(FR-009) — search never 404s.

---

## Error codes introduced by this feature

| Code | HTTP | When |
|------|------|------|
| `RESTAURANT_NOT_FOUND` | 404 | unknown or inactive restaurant id (direct, menu) |
| `DISH_NOT_FOUND` | 404 | unknown dish id, or dish whose restaurant is inactive |
| `VALIDATION_ERROR` | 400 | malformed id (non-UUID) — paging values are clamped instead |

Existing shared codes (`VALIDATION_ERROR` shape from 002) are reused; the two
`*_NOT_FOUND` codes are defined in the catalog module's `errors` file
(constitution VI).
