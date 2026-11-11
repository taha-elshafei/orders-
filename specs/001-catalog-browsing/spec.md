# Feature Specification: Restaurant Catalog & Browsing

**Feature Branch**: `001-catalog-browsing`

**Created**: 2026-11-11

**Status**: Draft

**Input**: User description: "First feature of a mini Talabat-like food ordering
platform. The platform hosts restaurants (starting with 2); customers can browse
restaurants, view their menus, and search — as the foundation before placing orders
(ordering, payment, and admin are later features)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Browse available restaurants (Priority: P1)

A customer opens the platform and sees the list of restaurants currently available
on it. For each restaurant they see its name, cuisine type, and a short description
so they can decide where to order from.

**Why this priority**: Without a visible list of restaurants there is nothing to
browse, order from, or grow with — this is the platform's front door and every other
story depends on it.

**Independent Test**: Can be fully tested by opening the browsing screen and
verifying that every active restaurant appears with its details; delivers the core
"value proposition" of a multi-restaurant platform.

**Acceptance Scenarios**:

1. **Given** the platform has 2 active restaurants, **When** the customer opens the
   restaurant list, **Then** both restaurants appear with name, cuisine, and
   description.
2. **Given** a restaurant has been deactivated by the platform, **When** the
   customer opens the restaurant list, **Then** that restaurant does not appear.
3. **Given** the customer is not signed in, **When** they open the restaurant list,
   **Then** they can still browse it fully (browsing requires no account).

---

### User Story 2 - View a restaurant's menu (Priority: P1)

A customer picks a restaurant from the list and views its full menu: items grouped
by category (e.g., Starters, Main Dishes, Drinks), each item showing its name,
description, price, and whether it is currently available.

**Why this priority**: The menu is what the customer actually chooses from; without
menu browsing the catalog has no purchase path into the later ordering feature.

**Independent Test**: Can be fully tested by selecting one restaurant and verifying
its menu renders grouped, priced items; delivers a self-contained browsing value.

**Acceptance Scenarios**:

1. **Given** a restaurant with menu items in 2+ categories, **When** the customer
   opens its menu, **Then** items appear grouped under their categories with correct
   name, description, price, and availability.
2. **Given** a menu item marked unavailable, **When** the customer views the menu,
   **Then** the item is visible but clearly marked as unavailable (and later cannot
   be ordered).
3. **Given** the customer opens a restaurant that does not exist, **When** the
   request is made, **Then** a clear "restaurant not found" message is shown
   (never a blank screen or raw error).

---

### User Story 3 - Search restaurants and dishes (Priority: P2)

A customer types a search term (e.g., "pizza" or a restaurant name) and sees
matching restaurants; matching is case-insensitive and covers restaurant names,
cuisine types, and dish names (a dish match shows the restaurant that serves it).

**Why this priority**: With only 2 restaurants a customer can eyeball the list, so
search accelerates but does not block the core journey; it becomes critical as the
platform grows.

**Independent Test**: Can be tested by searching for a term that matches one
restaurant and one dish and verifying relevant results return in both dimensions;
delivers value on top of Stories 1–2 without changing them.

**Acceptance Scenarios**:

1. **Given** a search term matching a restaurant by name or cuisine, **When** the
   customer searches, **Then** that restaurant appears in the results regardless of
   letter case.
2. **Given** a search term matching a dish name, **When** the customer searches,
   **Then** the results show the restaurant(s) serving that dish.
3. **Given** a search term matching nothing, **When** the customer searches,
   **Then** a friendly "no results" state is shown with guidance to try another term.

---

### User Story 4 - View dish details (Priority: P3)

A customer opens a specific dish to see its full details — name, description, price,
availability, and which restaurant it belongs to — before deciding to order it in a
later feature.

**Why this priority**: Nice-to-have depth for the browsing experience; the menu list
(User Story 2) already carries the essentials.

**Independent Test**: Can be tested by opening one dish directly and verifying all
its details render correctly; delivers value independently of list navigation.

**Acceptance Scenarios**:

1. **Given** an existing dish, **When** the customer opens its details, **Then**
   name, description, price, availability, and restaurant name are shown.
2. **Given** a non-existent dish id, **When** the customer opens its details,
   **Then** a clear "dish not found" message is shown.

---

### Edge Cases

- What happens when a restaurant has no menu items at all? → The customer sees an
  explicit "menu is empty" state, not an error.
- What happens when a restaurant is deactivated while a customer is viewing it?
  → The next load shows "restaurant not found"; nothing breaks mid-session.
- How does the system handle an unknown restaurant or dish id? → Structured
  "not found" error response, never a raw server error.
- What happens when a dish price changes? → Customers browsing afterwards see the
  new price; no stale caching of prices beyond the session.
- What happens when a page number beyond the last page is requested? → An empty
  result page with correct paging context is returned, never an error.
- What happens when a paging size outside the allowed range is requested? → The
  server clamps it to a sensible default, never trusts the client.
- What happens with an empty search term? → Treated as "browse all", not an error.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST list all active restaurants with their name, cuisine type,
  and short description.
- **FR-002**: System MUST hide deactivated restaurants from every browsing surface
  (list and search).
- **FR-003**: System MUST allow anyone to browse the catalog without an account.
- **FR-004**: System MUST show a restaurant's menu grouped by category.
- **FR-005**: Each menu item MUST expose name, description, price, availability
  status, and its parent restaurant.
- **FR-006**: System MUST allow searching restaurants by name and cuisine,
  case-insensitively.
- **FR-007**: System MUST allow searching dishes by name, case-insensitively, and
  resolve results to the restaurant serving them.
- **FR-008**: System MUST return a structured "not found" error for unknown
  restaurant or dish references.
- **FR-009**: System MUST show a "no results" state for searches that match nothing.
- **FR-010**: System MUST serve the initial catalog content (the 2 starting
  restaurants with their menus) from seeded data, so browsing works from day one.
- **FR-011**: All browsing endpoints MUST validate input server-side (e.g., search
  term shape, ids) and never trust client-side validation.
- **FR-012**: Restaurant listing, menu listing, and search results MUST be
  paginated: the user can move through results page by page, and each page carries
  its context (which page, how many total results) so users know where they are.

### Key Entities *(include if feature involves data)*

- **Restaurant**: Represents a food venue on the platform. Attributes: name,
  cuisine type, short description, active status. A restaurant owns its menu.
- **MenuCategory**: A grouping label within one restaurant's menu (e.g., Starters).
  Belongs to exactly one restaurant.
- **MenuItem**: A dish offered by a restaurant. Attributes: name, description,
  price, availability flag. Belongs to one category, which belongs to one restaurant.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A customer can go from opening the platform to viewing any
  restaurant's menu in under 30 seconds.
- **SC-002**: Every active restaurant (100%) appears in the browsing list; zero
  deactivated restaurants appear.
- **SC-003**: Any search matching existing content returns relevant results in
  under 2 seconds with the current catalog size.
- **SC-004**: A first-time user can complete "find a dish" without help or
  documentation on the first attempt (task completion rate ≥ 90% in testing).
- **SC-005**: All not-found and no-results situations show clear, human-readable
  messages (0 raw errors visible to users).

## Assumptions

- Browsing is anonymous in v1; authentication is a later feature's concern.
- Catalog content is managed by the platform (seeded initially); a restaurant/admin
  content-management UI is a separate later feature.
- Prices are displayed in EGP; no multi-currency support in v1.
- Catalog text (names, descriptions) is English-only in v1.
- With growth in mind, listing and search are paginated from day one (FR-012);
  the initial small catalog simply means early pages are mostly full.
- Item "extras/modifiers" (sizes, toppings) are out of scope; each menu item is a
  single priced dish for now.
