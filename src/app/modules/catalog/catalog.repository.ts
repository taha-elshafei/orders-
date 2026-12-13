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
  type MenuItem,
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

/** Flattened menu_items ⨝ menu_categories ⨝ restaurants row (US4). */
type DishJoinRow = {
  dishId: string;
  dishCategoryId: string;
  dishName: string;
  dishDescription: string;
  dishPricePiastres: number;
  dishImageUrl: string | null;
  dishIsAvailable: boolean;
  dishCreatedAt: Date;
  dishUpdatedAt: Date;
  restaurantId: string;
  restaurantName: string;
  restaurantCuisine: string;
  restaurantDescription: string;
  restaurantImageUrl: string | null;
  restaurantIsActive: boolean;
  restaurantCreatedAt: Date;
  restaurantUpdatedAt: Date;
};

/** Flattened menu_items ⨝ restaurants row for ordering reads (003, T006). */
export type OrderableDishJoinRow = {
  dishId: string;
  dishName: string;
  dishPricePiastres: number;
  dishIsAvailable: boolean;
  restaurantId: string;
  restaurantName: string;
  restaurantCuisine: string;
  restaurantIsActive: boolean;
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

  /**
   * US4 (T031): one dish by id with its parent restaurant — joined through
   * the category (research R7). Active restaurants only (FR-002): a dish of
   * a deactivated restaurant behaves as NOT found.
   */
  async getDishById(id: string): Promise<{ dish: MenuItem; restaurant: Restaurant } | null> {
    const row = (await this.db('menu_items as mi')
      .join('menu_categories as mc', 'mc.id', 'mi.category_id')
      .join('restaurants as r', 'r.id', 'mc.restaurant_id')
      .where('mi.id', id)
      .where('r.is_active', true)
      .select({
        dishId: 'mi.id',
        dishCategoryId: 'mi.category_id',
        dishName: 'mi.name',
        dishDescription: 'mi.description',
        dishPricePiastres: 'mi.price_piastres',
        dishImageUrl: 'mi.image_url',
        dishIsAvailable: 'mi.is_available',
        dishCreatedAt: 'mi.created_at',
        dishUpdatedAt: 'mi.updated_at',
        restaurantId: 'r.id',
        restaurantName: 'r.name',
        restaurantCuisine: 'r.cuisine',
        restaurantDescription: 'r.description',
        restaurantImageUrl: 'r.image_url',
        restaurantIsActive: 'r.is_active',
        restaurantCreatedAt: 'r.created_at',
        restaurantUpdatedAt: 'r.updated_at',
      })
      .first()) as DishJoinRow | undefined;

    if (row === undefined) return null;
    return {
      dish: mapMenuItemRow({
        id: row.dishId,
        category_id: row.dishCategoryId,
        name: row.dishName,
        description: row.dishDescription,
        price_piastres: row.dishPricePiastres,
        image_url: row.dishImageUrl,
        is_available: row.dishIsAvailable,
        created_at: row.dishCreatedAt,
        updated_at: row.dishUpdatedAt,
      }),
      restaurant: mapRestaurantRow({
        id: row.restaurantId,
        name: row.restaurantName,
        cuisine: row.restaurantCuisine,
        description: row.restaurantDescription,
        image_url: row.restaurantImageUrl,
        is_active: row.restaurantIsActive,
        created_at: row.restaurantCreatedAt,
        updated_at: row.restaurantUpdatedAt,
      }),
    };
  }

  /**
   * 003-cart-ordering (via CatalogPublicService, T006): dishes by id WITH
   * their restaurant's active state — deliberately NO is_active filter
   * (ordering must distinguish "unknown dish" → 404 from "deactivated
   * restaurant" → 409; contracts/ordering-api.md).
   */
  async findOrderableDishesByIds(ids: string[]): Promise<OrderableDishJoinRow[]> {
    if (ids.length === 0) return [];
    return await this.db('menu_items as mi')
      .join('menu_categories as mc', 'mc.id', 'mi.category_id')
      .join('restaurants as r', 'r.id', 'mc.restaurant_id')
      .whereIn('mi.id', ids)
      .select<OrderableDishJoinRow[]>({
        dishId: 'mi.id',
        dishName: 'mi.name',
        dishPricePiastres: 'mi.price_piastres',
        dishIsAvailable: 'mi.is_available',
        restaurantId: 'r.id',
        restaurantName: 'r.name',
        restaurantCuisine: 'r.cuisine',
        restaurantIsActive: 'r.is_active',
      });
  }

  /**
   * 003-cart-ordering (via CatalogPublicService, T006): one restaurant for
   * order placement — ACTIVE only (deactivated restaurants must not accept
   * new orders; null = unknown OR inactive).
   */
  async findActiveRestaurantById(
    id: string,
  ): Promise<{ id: string; name: string; cuisine: string } | null> {
    const row = (await this.db('restaurants')
      .where({ id, is_active: true })
      .first()) as RestaurantRow | undefined;
    return row ? { id: row.id, name: row.name, cuisine: row.cuisine } : null;
  }
}
