/**
 * Catalog PUBLIC service (T006) — the narrow cross-module boundary required
 * by constitution I (research D8): the ordering module reads menu/restaurant
 * state ONLY through this file, never by querying catalog tables itself.
 * Backed by the catalog repository; exposes exactly the ordering-facing reads.
 */
import type { Knex } from 'knex';
import { CatalogRepository, type OrderableDishJoinRow } from './catalog.repository.js';

/** A dish as ordering consumes it — current price + availability + restaurant state. */
export type OrderableDish = {
  id: string;
  name: string;
  /** minor units: 5500 = EGP 55.00 (integer piastres, research D2). */
  pricePiastres: number;
  /** false = visible but refused by ordering (DISH_UNAVAILABLE). */
  isAvailable: boolean;
  restaurant: {
    id: string;
    name: string;
    cuisine: string;
    /** false = deactivated: checkout must refuse (RESTAURANT_DEACTIVATED). */
    isActive: boolean;
  };
};

/** Active-restaurant summary for placement snapshots. */
export type ActiveRestaurant = { id: string; name: string; cuisine: string };

function toOrderableDish(row: OrderableDishJoinRow): OrderableDish {
  return {
    id: row.dishId,
    name: row.dishName,
    pricePiastres: row.dishPricePiastres,
    isAvailable: row.dishIsAvailable,
    restaurant: {
      id: row.restaurantId,
      name: row.restaurantName,
      cuisine: row.restaurantCuisine,
      isActive: row.restaurantIsActive,
    },
  };
}

export class CatalogPublicService {
  private readonly repository: CatalogRepository;

  constructor(db: Knex) {
    this.repository = new CatalogRepository(db);
  }

  /** One orderable dish by id — null = unknown dish. */
  async getOrderableDish(dishId: string): Promise<OrderableDish | null> {
    const dishes = await this.getOrderableDishes([dishId]);
    return dishes[0] ?? null;
  }

  /** Batched variant — cart enrichment resolves N lines in ONE query. */
  async getOrderableDishes(dishIds: string[]): Promise<OrderableDish[]> {
    const rows = await this.repository.findOrderableDishesByIds(dishIds);
    return rows.map(toOrderableDish);
  }

  /** Active restaurant summary — null = unknown OR deactivated. */
  async getActiveRestaurant(restaurantId: string): Promise<ActiveRestaurant | null> {
    return this.repository.findActiveRestaurantById(restaurantId);
  }
}
