/**
 * Restaurant domain entity + row mapping (T004) — snake_case DB rows in,
 * camelCase domain/API types out (contracts/catalog-api.md). No secrets here;
 * the public shape is produced only via `toPublicRestaurant()`.
 */

/** Full domain entity — timestamps included (repository-facing). */
export type Restaurant = {
  id: string; // UUID (constitution)
  name: string;
  /** free label used by search, e.g. "Egyptian", "Italian" */
  cuisine: string;
  /** short blurb shown on the list card */
  description: string;
  /** web-relative photo path ("/images/restaurants/….jpg") or null */
  imageUrl: string | null;
  isActive: boolean; // false = hidden from list & search (FR-002)
  createdAt: Date;
  updatedAt: Date;
};

/** Shape returned by the API (contracts/catalog-api.md). */
export type PublicRestaurant = {
  id: string;
  name: string;
  cuisine: string;
  description: string;
  imageUrl: string | null;
};

/** snake_case row as Postgres (via Knex) returns it. */
export type RestaurantRow = {
  id: string;
  name: string;
  cuisine: string;
  description: string;
  image_url: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

export function mapRestaurantRow(row: RestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    cuisine: row.cuisine,
    description: row.description,
    imageUrl: row.image_url ?? null,
    isActive: row.is_active,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function toPublicRestaurant(restaurant: Restaurant): PublicRestaurant {
  return {
    id: restaurant.id,
    name: restaurant.name,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    imageUrl: restaurant.imageUrl,
  };
}
