/**
 * Catalog repository (T007) — the only place the catalog tables are queried
 * (constitution IV/I). Knex instance injection matches the users module's
 * repository style. Methods are added per user story (US1–US4).
 */
import type { Knex } from 'knex';
import { mapRestaurantRow, type Restaurant, type RestaurantRow } from './restaurant.entity.js';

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
}
