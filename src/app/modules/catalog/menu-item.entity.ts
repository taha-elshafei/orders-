/**
 * Menu domain entities + row mapping (T004) — categories and items as exposed
 * in contracts/catalog-api.md. Prices stay integer piastres end-to-end
 * (research R4); only the web layer formats EGP. Items reach their restaurant
 * through the category (research R7) — no direct restaurant reference here.
 */

/** Full menu-item domain entity (repository-facing). */
export type MenuItem = {
  id: string; // UUID (constitution)
  categoryId: string;
  name: string;
  description: string;
  /** minor units: 5500 = EGP 55.00 */
  pricePiastres: number;
  /** web-relative photo path ("/images/dishes/….jpg") or null */
  imageUrl: string | null;
  isAvailable: boolean; // false = visible but marked unavailable
  createdAt: Date;
  updatedAt: Date;
};

/** Menu category — grouping label inside one restaurant's menu. */
export type MenuCategory = {
  id: string; // UUID (constitution)
  restaurantId: string;
  name: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
};

/** Shape returned by the API (contracts/catalog-api.md). */
export type PublicMenuItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  pricePiastres: number;
  imageUrl: string | null;
  isAvailable: boolean;
};

/** Menu screen payload: category with its items (FR-004). */
export type MenuCategoryWithItems = {
  id: string;
  name: string;
  items: PublicMenuItem[];
};

/** snake_case rows as Postgres (via Knex) returns them. */
export type MenuItemRow = {
  id: string;
  category_id: string;
  name: string;
  description: string;
  price_piastres: number;
  image_url: string | null;
  is_available: boolean;
  created_at: Date;
  updated_at: Date;
};

export type MenuCategoryRow = {
  id: string;
  restaurant_id: string;
  name: string;
  position: number;
  created_at: Date;
  updated_at: Date;
};

export function mapMenuItemRow(row: MenuItemRow): MenuItem {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    description: row.description,
    pricePiastres: row.price_piastres,
    imageUrl: row.image_url ?? null,
    isAvailable: row.is_available,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function mapMenuCategoryRow(row: MenuCategoryRow): MenuCategory {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    position: row.position,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function toPublicMenuItem(item: MenuItem): PublicMenuItem {
  return {
    id: item.id,
    categoryId: item.categoryId,
    name: item.name,
    description: item.description,
    pricePiastres: item.pricePiastres,
    imageUrl: item.imageUrl,
    isAvailable: item.isAvailable,
  };
}
