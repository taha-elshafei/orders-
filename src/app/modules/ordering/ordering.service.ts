/**
 * Ordering service (T013 US1 cart half) — pure orchestration between the
 * repository, the catalog public service, and the HTTP layer: no HTTP
 * knowledge, no query logic (Principle I/IV). Cart prices are ALWAYS
 * recomputed from the CURRENT menu (research D5) — the client never sends
 * money values. Response shapes follow contracts/ordering-api.md exactly.
 */
import type { OrderableDish } from '../catalog/catalog-public.service.js';
import type { CartRestaurant, CartSummary, PublicCartLine } from './order.entity.js';
import type { AddLineInput, SetQuantityInput } from './ordering.dto.js';
import {
  cartLineNotFound,
  cartRestaurantConflict,
  dishNotFound,
  dishUnavailable,
} from './ordering.errors.js';
import type { OrderingRepository } from './ordering.repository.js';

/** GET /api/cart, POST /api/cart/lines, PATCH/DELETE lines — all wrap `{ cart }`. */
export type CartResult = { cart: CartSummary };

export type OrderingServiceDeps = {
  orderingRepository: OrderingRepository;
  catalogPublicService: OrderableDishSource;
};

/**
 * The slice of the catalog public service the ordering service consumes —
 * the narrow interface from research D8 (production wiring: CatalogPublicService;
 * tests may double THIS contract).
 */
export type OrderableDishSource = {
  getOrderableDish(dishId: string): Promise<OrderableDish | null>;
  getOrderableDishes(dishIds: string[]): Promise<OrderableDish[]>;
  getActiveRestaurant(restaurantId: string): Promise<{ id: string; name: string; cuisine: string } | null>;
};

export class OrderingService {
  constructor(private readonly deps: OrderingServiceDeps) {}

  /** US1: the priced cart — an empty cart is a valid state, never an error (FR-004). */
  async getCart(userId: string): Promise<CartResult> {
    return { cart: await this.buildCartSummary(userId) };
  }

  /**
   * US1: add a dish — repeated adds merge (FR-002); a dish from another
   * restaurant is refused with the current restaurant named unless the caller
   * explicitly replaces (FR-003, research D4).
   */
  async addToCart(userId: string, input: AddLineInput): Promise<CartResult> {
    const dish = await this.requireOrderableDish(input.dishId);
    if (!dish.isAvailable) throw dishUnavailable();

    const existingLines = await this.deps.orderingRepository.listLines(userId);
    if (existingLines.length > 0) {
      const current = await this.resolveCurrentRestaurant(
        existingLines.map((line) => line.dishId),
      );
      if (current !== null && current.id !== dish.restaurant.id) {
        if (!input.replaceRestaurant) {
          throw cartRestaurantConflict(current.name);
        }
        await this.deps.orderingRepository.replaceCartWithLine(userId, dish.id, input.quantity);
        return { cart: await this.buildCartSummary(userId) };
      }
    }

    await this.deps.orderingRepository.addLine(userId, dish.id, input.quantity);
    return { cart: await this.buildCartSummary(userId) };
  }

  /** US1: absolute quantity set on one line (FR-005). */
  async setQuantity(userId: string, dishId: string, input: SetQuantityInput): Promise<CartResult> {
    const updated = await this.deps.orderingRepository.setQuantity(userId, dishId, input.quantity);
    if (updated === null) throw cartLineNotFound();
    return { cart: await this.buildCartSummary(userId) };
  }

  /** US1: remove one line (FR-005). */
  async removeLine(userId: string, dishId: string): Promise<CartResult> {
    const removed = await this.deps.orderingRepository.removeLine(userId, dishId);
    if (!removed) throw cartLineNotFound();
    return { cart: await this.buildCartSummary(userId) };
  }

  /** US1: empty the whole cart — the "start over" escape (spec edge cases). */
  async clearCart(userId: string): Promise<CartResult> {
    await this.deps.orderingRepository.clearCart(userId);
    return { cart: await this.buildCartSummary(userId) };
  }

  /**
   * A dish the customer may add: it must exist AND belong to an ACTIVE
   * restaurant — otherwise it is simply not found (contract semantics,
   * same as the catalog module).
   */
  private async requireOrderableDish(dishId: string): Promise<OrderableDish> {
    const dish = await this.deps.catalogPublicService.getOrderableDish(dishId);
    if (dish?.restaurant.isActive !== true) throw dishNotFound(); // null OR inactive → not found
    return dish;
  }

  /**
   * The cart's single restaurant, resolved from the CURRENT menu state of its
   * lines (lines store dish ids only — research D3/D5). null = a line's dish
   * row vanished (defensive; the FK cascade should have removed the line).
   */
  private async resolveCurrentRestaurant(dishIds: string[]): Promise<CartRestaurant | null> {
    const dishes = await this.deps.catalogPublicService.getOrderableDishes(dishIds);
    const first = dishes[0];
    return first?.restaurant
      ? {
          id: first.restaurant.id,
          name: first.restaurant.name,
          cuisine: first.restaurant.cuisine,
        }
      : null;
  }

  /** Rebuilds the priced summary from CURRENT menu prices on every call (D5). */
  private async buildCartSummary(userId: string): Promise<CartSummary> {
    const lines = await this.deps.orderingRepository.listLines(userId);
    if (lines.length === 0) {
      return { restaurant: null, lines: [], totalPiastres: 0 };
    }

    const dishes = await this.deps.catalogPublicService.getOrderableDishes(
      lines.map((line) => line.dishId),
    );
    const dishById = new Map(dishes.map((dish) => [dish.id, dish]));

    const pricedLines: PublicCartLine[] = [];
    for (const line of lines) {
      const dish = dishById.get(line.dishId);
      if (dish === undefined) continue; // defensive (see resolveCurrentRestaurant)
      pricedLines.push({
        dishId: dish.id,
        name: dish.name,
        unitPricePiastres: dish.pricePiastres,
        quantity: line.quantity,
        lineTotalPiastres: dish.pricePiastres * line.quantity,
      });
    }

    const firstDish = dishes[0];
    const restaurant: CartRestaurant | null = firstDish?.restaurant
      ? {
          id: firstDish.restaurant.id,
          name: firstDish.restaurant.name,
          cuisine: firstDish.restaurant.cuisine,
        }
      : null;

    return {
      restaurant,
      lines: pricedLines,
      totalPiastres: pricedLines.reduce((sum, line) => sum + line.lineTotalPiastres, 0),
    };
  }
}
