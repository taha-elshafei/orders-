/**
 * Catalog repository (T007) — the only place the catalog tables are queried
 * (constitution IV/I). Knex instance injection matches the users module's
 * repository style. Methods are added per user story (US1–US4).
 */
import type { Knex } from 'knex';
import { mapRestaurantRow, type Restaurant, type RestaurantRow } from './restaurant.entity.js';
import {
  mapMenuCategoryRow,
  mapMenuItemRow,
  toPublicMenuItem,
  type MenuCategoryRow,
  type MenuCategoryWithItems,
  type MenuItemRow,
} from './menu-item.entity.js';

export type ListRestaurantsParams = {
  page: number;
  pageSize: number;
};

export type ListRestaurantsResult = {
  restaurants: Restaurant[];
  page: number;
  pageSize: number;
  /** Active restaurants only — the number every browsing surface shows. */
  total: number;
};

export class CatalogRepository {
  constructor(private readonly db: Knex) {}

  /**
   * US1 (T010): active restaurants, name-ordered, offset-paged (FR-001/FR-002,
   * FR-012). Two queries: the page slice + the active COUNT for context.
   */
  async listRestaurants(params: ListRestaurantsParams): Promise<ListRestaurantsResult> {
    const offset = (params.page - 1) * params.pageSize;
    const rows = (await this.db('restaurants')
      .where({ is_active: true })
      .orderBy('name')
      .limit(params.pageSize)
      .offset(offset)
      .select()) as RestaurantRow[];

    const countResult: { rows: { total: number }[] } = await this.db.raw(
      'SELECT COUNT(*)::int AS total FROM restaurants WHERE is_active = ?',
      [true],
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    return {
      restaurants: rows.map(mapRestaurantRow),
      page: params.page,
      pageSize: params.pageSize,
      total,
    };
  }

  /**
   * US2 (T018): one restaurant by id — ACTIVE only, since browsing surfaces
   * never expose deactivated restaurants (FR-002; spec edge case).
   */
  async findRestaurantById(id: string): Promise<Restaurant | null> {
    const row = (await this.db('restaurants')
      .where({ id, is_active: true })
      .first()) as RestaurantRow | undefined;
    return row ? mapRestaurantRow(row) : null;
  }

  /**
   * US2 (T018): a restaurant's grouped menu — two queries (categories by
   * `position, name`; items by `category_id IN (…)` ordered by name), then
   * grouped in memory. Unavailable items are INCLUDED (FR-005); empty menu →
   * empty array (not an error).
   */
  async getMenu(restaurantId: string): Promise<MenuCategoryWithItems[]> {
    const categoryRows = (await this.db('menu_categories')
      .where({ restaurant_id: restaurantId })
      .orderBy('position')
      .orderBy('name')
      .select()) as MenuCategoryRow[];

    if (categoryRows.length === 0) return [];

    const itemRows = (await this.db('menu_items')
      .whereIn(
        'category_id',
        categoryRows.map((c) => c.id),
      )
      .orderBy('name')
      .select()) as MenuItemRow[];

    return categoryRows.map((categoryRow) => {
      const category = mapMenuCategoryRow(categoryRow);
      return {
        id: category.id,
        name: category.name,
        items: itemRows
          .filter((row) => row.category_id === category.id)
          .map((row) => toPublicMenuItem(mapMenuItemRow(row))),
      };
    });
  }
}
