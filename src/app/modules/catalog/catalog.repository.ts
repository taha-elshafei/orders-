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

/** A search hit: the restaurant, plus the dish names that matched (FR-007). */
export type RestaurantSearchHit = Restaurant & { matchedDishNames: string[] | undefined };

export type SearchResult = {
  restaurants: RestaurantSearchHit[];
  page: number;
  pageSize: number;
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

  /**
   * US3 (T025): case-insensitive ILIKE search (research R1) over restaurant
   * name, cuisine, AND dish name — a dish match resolves to the restaurant
   * serving it (FR-007, research R5). Results are name-ordered, deduplicated
   * by restaurant (one row even when it matches on several fronts), and carry
   * `matchedDishNames` for the UI to explain WHY it matched.
   *
   * Scale note: the full active-match set is fetched then sliced in memory —
   * correct and simplest at the current catalog size; revisit with a COUNT
   * query if the catalog grows orders of magnitude (R1 future note).
   */
  async search(term: string, params: ListRestaurantsParams): Promise<SearchResult> {
    const pattern = `%${term}%`;
    const offset = (params.page - 1) * params.pageSize;

    const dishRestaurantIds = this.db('menu_items as mi')
      .join('menu_categories as mc', 'mc.id', 'mi.category_id')
      .join('restaurants as dr', 'dr.id', 'mc.restaurant_id')
      .where('dr.is_active', true)
      .where('mi.name', 'ilike', pattern)
      .select('mc.restaurant_id');

    const matchingRows = await this.db('restaurants as r')
      .where('r.is_active', true)
      .andWhere((builder) => {
        builder
          .where('r.name', 'ilike', pattern)
          .orWhere('r.cuisine', 'ilike', pattern)
          .orWhereIn('r.id', dishRestaurantIds);
      })
      .orderBy('r.name')
      .select<RestaurantRow[]>('r.*');

    const total = matchingRows.length;
    const pageRows = matchingRows.slice(offset, offset + params.pageSize);
    if (pageRows.length === 0) {
      return { restaurants: [], page: params.page, pageSize: params.pageSize, total };
    }

    // Dish-name explanations for the PAGE's restaurants only.
    const dishRows = await this.db('menu_items as mi')
      .join('menu_categories as mc', 'mc.id', 'mi.category_id')
      .join('restaurants as dr', 'dr.id', 'mc.restaurant_id')
      .where('dr.is_active', true)
      .where('mi.name', 'ilike', pattern)
      .whereIn(
        'mc.restaurant_id',
        pageRows.map((row) => row.id),
      )
      .orderBy('mi.name')
      .select<{ rid: string; dish: string }[]>('mc.restaurant_id as rid', 'mi.name as dish');

    const dishesByRestaurant = new Map<string, string[]>();
    for (const row of dishRows) {
      const names = dishesByRestaurant.get(row.rid) ?? [];
      names.push(row.dish);
      dishesByRestaurant.set(row.rid, names);
    }

    return {
      restaurants: pageRows.map((row) => {
        const restaurant = mapRestaurantRow(row);
        return {
          ...restaurant,
          matchedDishNames: dishesByRestaurant.get(restaurant.id),
        };
      }),
      page: params.page,
      pageSize: params.pageSize,
      total,
    };
  }
}
