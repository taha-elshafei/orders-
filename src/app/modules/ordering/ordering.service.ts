/**
 * Ordering service (T013 cart half, T027 checkout half) — pure orchestration
 * between the repository, the catalog public service, and the payment
 * provider port: no HTTP knowledge, no query logic (Principle I/IV). Cart
 * prices are ALWAYS recomputed from the CURRENT menu (research D5) — the
 * client never sends money values. Response shapes follow
 * contracts/ordering-api.md exactly.
 */
import type { OrderableDish } from '../catalog/catalog-public.service.js';
import type { PaymentProvider, RetrievedSession } from '../../../pkg/payment/payment-provider.js';
import { PaymentSessionLookupError } from '../../../pkg/payment/payment-provider.js';
import { internalError } from '../../../lib/error/app-error.js';
import type {
  CartRestaurant,
  CartSummary,
  Order,
  PublicCartLine,
  PublicOrder,
  PublicOrderLine,
} from './order.entity.js';
import { toPublicOrder } from './order.entity.js';
import type { AddLineInput, CheckoutInput, ConfirmPaymentInput, SetQuantityInput } from './ordering.dto.js';
import {
  cartLineNotFound,
  cartRestaurantConflict,
  dishNotFound,
  dishUnavailable,
  emptyCart,
  orderNotFound,
  paymentNotCompleted,
  paymentProviderError,
  paymentSessionNotFound,
  restaurantDeactivated,
} from './ordering.errors.js';
import type { OrderingRepository } from './ordering.repository.js';

/** GET /api/cart, POST /api/cart/lines, PATCH/DELETE lines — all wrap `{ cart }`. */
export type CartResult = { cart: CartSummary };

export type OrderingServiceDeps = {
  orderingRepository: OrderingRepository;
  catalogPublicService: OrderableDishSource;
  /**
   * null = no Stripe key configured — card checkout degrades to a structured
   * PAYMENT_PROVIDER_ERROR instead of crashing (config contract).
   */
  paymentProvider: PaymentProvider | null;
  /** Web origin — Stripe's success/cancel URLs point back at these pages. */
  webBaseUrl: string;
};

/** COD placement (201) / card session start (202) — discriminated for the controller. */
export type CheckoutResult =
  | { kind: 'order'; order: PublicOrder; replay: boolean }
  | { kind: 'checkout'; checkout: { sessionId: string; checkoutUrl: string } };

export type ConfirmPaymentResult = { order: PublicOrder; replay: boolean };

/** US4 (T033): an order WITHOUT its lines — the lighter list contract. */
export type OrderSummary = Omit<PublicOrder, 'lines'>;

/** GET /api/orders → paged history context (catalog convention). */
export type OrderHistoryResult = {
  orders: OrderSummary[];
  page: number;
  pageSize: number;
  total: number;
};

/** The list's lighter public shape — same snapshots, no lines. */
function toOrderSummary(order: Order): OrderSummary {
  const publicOrder = toPublicOrder(order, []);
  return {
    id: publicOrder.id,
    reference: publicOrder.reference,
    restaurant: publicOrder.restaurant,
    status: publicOrder.status,
    paymentMethod: publicOrder.paymentMethod,
    paymentState: publicOrder.paymentState,
    paymentReference: publicOrder.paymentReference,
    deliveryAddress: publicOrder.deliveryAddress,
    deliveryPhone: publicOrder.deliveryPhone,
    totalPiastres: publicOrder.totalPiastres,
    placedAt: publicOrder.placedAt,
  };
}

/**
 * Postgres reports the LOSING side of a payment-reference race as a unique
 * violation on `orders_payment_reference_unique`. Knex rethrows the raw driver
 * error, so the guard reads the fields defensively from an unknown value.
 */
function isDuplicatePaymentReference(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; constraint?: unknown };
  return candidate.code === '23505' && candidate.constraint === 'orders_payment_reference_unique';
}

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
    // The dish lookup and the current lines are independent — one round trip
    // instead of two (each costs a full DB RTT on managed Postgres).
    const [dish, existingLines] = await Promise.all([
      this.requireOrderableDish(input.dishId),
      this.deps.orderingRepository.listLines(userId),
    ]);
    if (!dish.isAvailable) throw dishUnavailable();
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

  // ── US3 (T027): checkout orchestration ─────────────────────────────────

  /**
   * POST /api/orders — the SINGLE checkout endpoint for both methods (D1).
   * COD places immediately; card starts a provider session and creates NO
   * order until the payment confirms (FR-015). A repeated Idempotency-Key
   * returns the ORIGINAL order instead of placing again (FR-011, D7).
   */
  async checkout(
    userId: string,
    input: CheckoutInput,
    idempotencyKey: string | undefined,
  ): Promise<CheckoutResult> {
    // 1. Idempotent placement first (D7): the replay short-circuits BEFORE
    //    any pricing — the original order is returned untouched.
    if (idempotencyKey !== undefined) {
      const existing = await this.deps.orderingRepository.findByIdempotencyKey(
        userId,
        idempotencyKey,
      );
      if (existing !== null) {
        return { kind: 'order', order: await this.hydrateOrder(existing), replay: true };
      }
    }

    // 2. Re-validate against the CURRENT menu (D5) — authoritative pricing
    //    for both the charge and the immutable snapshots.
    const priced = await this.priceCartForCheckout(userId);

    // 3. Route by payment method.
    if (input.paymentMethod === 'card') {
      return this.startCardCheckout(userId, input, priced);
    }

    // 4. COD: order + snapshot lines + cart clear in ONE transaction (FR-012).
    const placed = await this.deps.orderingRepository.createOrderWithLines(
      {
        userId,
        restaurantId: priced.restaurant.id,
        restaurantName: priced.restaurant.name,
        deliveryAddress: input.deliveryAddress,
        deliveryPhone: input.deliveryPhone,
        paymentMethod: 'cash_on_delivery',
        paymentState: 'pay_on_delivery',
        paymentReference: null,
        idempotencyKey: idempotencyKey ?? null,
        totalPiastres: priced.totalPiastres,
        lines: priced.lines,
      },
      { clearCartForUser: userId },
    );
    return { kind: 'order', order: await this.hydrateOrder(placed), replay: false };
  }

  /**
   * POST /api/orders/payment-confirm — finish a card checkout (D1). The
   * session is re-fetched server-to-server (the client can never forge the
   * paid state), verified against the caller, and the paid order is created
   * with its snapshot lines + cart clear in ONE transaction.
   */
  async confirmPayment(userId: string, input: ConfirmPaymentInput): Promise<ConfirmPaymentResult> {
    const provider = this.deps.paymentProvider;
    if (provider === null) throw paymentProviderError();

    let retrieved: RetrievedSession;
    try {
      retrieved = await provider.retrieveSession(input.sessionId);
    } catch (error) {
      if (error instanceof PaymentSessionLookupError) throw paymentSessionNotFound();
      console.error('[ordering] retrieveSession failed:', error); // provider outage (502)
      throw paymentProviderError();
    }

    // A session owned by someone else is indistinguishable from a missing
    // one — same 404, no existence leak.
    if (retrieved.metadata.userId !== userId) throw paymentSessionNotFound();

    // The customer may hit the return URL before completing payment — the
    // cart is preserved for a clean retry (FR-006 card leg).
    if (!retrieved.paid) throw paymentNotCompleted();
    if (retrieved.paymentIntentId === null) {
      console.error('[ordering] paid session without a payment reference:', input.sessionId);
      throw paymentProviderError();
    }

    // Idempotent confirm (D7): a repeated confirm (double-tap / refresh on
    // the return page) returns the order the FIRST confirm created.
    const existing = await this.deps.orderingRepository.findByPaymentReference(
      userId,
      retrieved.paymentIntentId,
    );
    if (existing !== null) {
      return { order: await this.hydrateOrder(existing), replay: true };
    }

    // The money taken must match recorded lines — snapshot the CURRENT
    // priced cart and clear it in the SAME transaction (FR-012).
    const priced = await this.priceCartForCheckout(userId);
    const paymentIntentId = retrieved.paymentIntentId;
    let placed: Awaited<ReturnType<typeof this.deps.orderingRepository.createOrderWithLines>>;
    try {
      placed = await this.deps.orderingRepository.createOrderWithLines({
        userId,
        restaurantId: priced.restaurant.id,
        restaurantName: priced.restaurant.name,
        deliveryAddress: retrieved.metadata.deliveryAddress,
        deliveryPhone: retrieved.metadata.deliveryPhone,
        paymentMethod: 'card',
        paymentState: 'paid',
        paymentReference: paymentIntentId,
        idempotencyKey: null,
        totalPiastres: priced.totalPiastres,
        lines: priced.lines,
      }, { clearCartForUser: userId });
    } catch (error) {
      // Two confirms can race PAST the lookup above (StrictMode's doubled
      // effect, two tabs, a retry). The unique index on payment_reference
      // picks one winner; the loser must return that order as a replay
      // instead of surfacing a 500 (observed in the live Stripe return).
      if (isDuplicatePaymentReference(error)) {
        const raced = await this.deps.orderingRepository.findByPaymentReference(
          userId,
          paymentIntentId,
        );
        if (raced !== null) return { order: await this.hydrateOrder(raced), replay: true };
      }
      throw error;
    }
    return { order: await this.hydrateOrder(placed), replay: false };
  }

  // ── US4 (T033): order history ──────────────────────────────────────────

  /**
   * GET /api/orders — the caller's own orders, most recent first, paged.
   * Summaries carry no lines (light list); `total` is the caller's full count
   * so the UI can paginate honestly (FR-013).
   */
  async listMyOrders(
    userId: string,
    paging: { page: number; pageSize: number },
  ): Promise<OrderHistoryResult> {
    const { orders, total } = await this.deps.orderingRepository.listByUser(
      userId,
      paging.page,
      paging.pageSize,
    );
    return {
      orders: orders.map(toOrderSummary),
      page: paging.page,
      pageSize: paging.pageSize,
      total,
    };
  }

  /**
   * GET /api/orders/:id — one of the caller's orders with its snapshot lines
   * (SC-004 — the immutable record). Another customer's id is the SAME 404
   * as an unknown id: no existence leak (contract).
   */
  async getMyOrder(userId: string, orderId: string): Promise<{ order: PublicOrder }> {
    const stored = await this.deps.orderingRepository.findByIdWithLines(orderId);
    if (stored?.order.userId !== userId) throw orderNotFound();
    return { order: toPublicOrder(stored.order, stored.lines) };
  }

  // ── US3 (T027) private helpers ─────────────────────────────────────────

  /**
   * The checkout-time re-validation (D5/FR-007): an empty cart is a friendly
   * 409; a deactivated restaurant kills the whole cart; unavailable lines
   * are NAMED in the error details so the UI can flag them (cart preserved).
   */
  private async priceCartForCheckout(userId: string): Promise<{
    restaurant: { id: string; name: string };
    lines: PublicOrderLine[];
    totalPiastres: number;
  }> {
    const lines = await this.deps.orderingRepository.listLines(userId);
    if (lines.length === 0) throw emptyCart();

    const dishes = await this.deps.catalogPublicService.getOrderableDishes(
      lines.map((line) => line.dishId),
    );
    const dishById = new Map(dishes.map((dish) => [dish.id, dish]));

    const deactivated = dishes.find((dish) => dish.restaurant.isActive === false);
    if (deactivated !== undefined) throw restaurantDeactivated();

    const unavailable = lines.filter((line) => {
      const dish = dishById.get(line.dishId);
      return dish === undefined || dish.isAvailable === false;
    });
    if (unavailable.length > 0) {
      throw dishUnavailable(
        unavailable.map((line) => {
          const dish = dishById.get(line.dishId);
          return {
            field: 'dishId',
            message: `${dish?.name ?? line.dishId} is currently unavailable.`,
          };
        }),
      );
    }

    const pricedLines: PublicOrderLine[] = lines.map((line) => {
      const dish = dishById.get(line.dishId);
      if (dish === undefined) throw internalError('Cart dish vanished after availability check.');
      return {
        dishId: dish.id,
        dishName: dish.name,
        unitPricePiastres: dish.pricePiastres,
        quantity: line.quantity,
        lineTotalPiastres: dish.pricePiastres * line.quantity,
      };
    });

    const first = dishes[0];
    if (first === undefined) throw emptyCart(); // unreachable per the checks above
    return {
      restaurant: { id: first.restaurant.id, name: first.restaurant.name },
      lines: pricedLines,
      totalPiastres: pricedLines.reduce((sum, line) => sum + line.lineTotalPiastres, 0),
    };
  }

  /**
   * The card leg: start a hosted session and return it — NO order row, cart
   * untouched until the payment confirms (FR-015). Provider failures are a
   * structured 502 (cart preserved, retry encouraged).
   */
  private async startCardCheckout(
    userId: string,
    input: CheckoutInput,
    priced: { restaurant: { id: string; name: string }; totalPiastres: number },
  ): Promise<CheckoutResult> {
    const provider = this.deps.paymentProvider;
    if (provider === null) throw paymentProviderError(); // no Stripe key configured

    try {
      const session = await provider.createCheckoutSession({
        userId,
        restaurantId: priced.restaurant.id,
        deliveryAddress: input.deliveryAddress,
        deliveryPhone: input.deliveryPhone,
        totalPiastres: priced.totalPiastres,
        successUrl: `${this.deps.webBaseUrl}/checkout/return?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${this.deps.webBaseUrl}/cart`,
      });
      return {
        kind: 'checkout',
        checkout: { sessionId: session.sessionId, checkoutUrl: session.url },
      };
    } catch (error) {
      console.error('[ordering] createCheckoutSession failed:', error);
      throw paymentProviderError();
    }
  }

  /** Re-reads an order with its snapshot lines and maps it to the public shape. */
  private async hydrateOrder(order: Order): Promise<PublicOrder> {
    const stored = await this.deps.orderingRepository.findByIdWithLines(order.id);
    if (stored === null) throw internalError('Order vanished immediately after placement.');
    return toPublicOrder(stored.order, stored.lines);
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
