/**
 * Catalog service (T011) — pure orchestration between the repository and the
 * HTTP layer: no HTTP knowledge, no query logic (Principle I/IV). Shapes the
 * module's public results exactly as contracts/catalog-api.md dictates.
 */
import type { CatalogRepository } from './catalog.repository.js';
import type { ListRestaurantsParams, RestaurantSearchHit } from './catalog.repository.js';
import { toPublicRestaurant, type PublicRestaurant } from './restaurant.entity.js';
import type { MenuCategoryWithItems } from './menu-item.entity.js';
import { restaurantNotFound } from './catalog.errors.js';

export type RestaurantListResult = {
  restaurants: PublicRestaurant[];
  page: number;
  pageSize: number;
  total: number;
};

export type RestaurantSearchResult = {
  restaurants: (PublicRestaurant & { matchedDishNames?: string[] })[];
  page: number;
  pageSize: number;
  total: number;
};

export type RestaurantResult = { restaurant: PublicRestaurant };

export type RestaurantMenuResult = {
  restaurant: PublicRestaurant;
  categories: MenuCategoryWithItems[];
};

export type CatalogServiceDeps = {
  catalogRepository: CatalogRepository;
};

export class CatalogService {
  constructor(private readonly deps: CatalogServiceDeps) {}

  /** US1: list active restaurants with paging context (FR-001/FR-002/FR-012). */
  async listRestaurants(params: ListRestaurantsParams): Promise<RestaurantListResult> {
    const { restaurants, page, pageSize, total } =
      await this.deps.catalogRepository.listRestaurants(params);
    return {
      restaurants: restaurants.map(toPublicRestaurant),
      page,
      pageSize,
      total,
    };
  }

  /** US2: one active restaurant, or RESTAURANT_NOT_FOUND (T019). */
  async getRestaurant(id: string): Promise<RestaurantResult> {
    const restaurant = await this.deps.catalogRepository.findRestaurantById(id);
    if (restaurant === null) {
      throw restaurantNotFound();
    }
    return { restaurant: toPublicRestaurant(restaurant) };
  }

  /** US2: the grouped menu — unknown/inactive → RESTAURANT_NOT_FOUND; empty menu → []. */
  async getRestaurantMenu(id: string): Promise<RestaurantMenuResult> {
    const restaurant = await this.deps.catalogRepository.findRestaurantById(id);
    if (restaurant === null) {
      throw restaurantNotFound();
    }
    const categories = await this.deps.catalogRepository.getMenu(restaurant.id);
    return { restaurant: toPublicRestaurant(restaurant), categories };
  }

  /**
   * US3: case-insensitive search; an empty/missing term = browse-all
   * (spec edge case) — same shape, no matchedDishNames.
   */
  async searchRestaurants(
    term: string | undefined,
    params: ListRestaurantsParams,
  ): Promise<RestaurantSearchResult> {
    if (term === undefined) {
      return this.listRestaurants(params);
    }
    const { restaurants, page, pageSize, total } = await this.deps.catalogRepository.search(
      term,
      params,
    );
    return {
      restaurants: restaurants.map((hit: RestaurantSearchHit) => {
        const publicHit = toPublicRestaurant(hit);
        return hit.matchedDishNames === undefined
          ? publicHit
          : { ...publicHit, matchedDishNames: hit.matchedDishNames };
      }),
      page,
      pageSize,
      total,
    };
  }
}
