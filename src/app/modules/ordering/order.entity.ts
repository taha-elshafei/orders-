/**
 * Ordering domain entities + row mapping (T003) — snake_case DB rows in,
 * camelCase domain/API types out (contracts/ordering-api.md). Money stays
 * integer piastres end-to-end (research D2); order snapshots are immutable
 * after placement (FR-010, SC-004).
 */

/** v1 lifecycle ends at "placed" (spec assumption — future features extend). */
export type OrderStatus = 'placed';
export type PaymentMethod = 'cash_on_delivery' | 'card';
export type PaymentState = 'pay_on_delivery' | 'paid';

/** Full cart-line domain entity (repository-facing). Prices are NEVER stored. */
export type CartLine = {
  id: string; // UUID (constitution)
  userId: string;
  dishId: string;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
};

/** snake_case row as Postgres (via Knex) returns it. */
export type CartLineRow = {
  id: string;
  user_id: string;
  dish_id: string;
  quantity: number;
  created_at: Date;
  updated_at: Date;
};

export function mapCartLineRow(row: CartLineRow): CartLine {
  return {
    id: row.id,
    userId: row.user_id,
    dishId: row.dish_id,
    quantity: row.quantity,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** Cart line as exposed — price is ALWAYS the current menu price (FR-006). */
export type PublicCartLine = {
  dishId: string;
  name: string;
  /** minor units: 5500 = EGP 55.00 */
  unitPricePiastres: number;
  quantity: number;
  lineTotalPiastres: number;
};

/** The cart's single restaurant (all lines share one — research D4). */
export type CartRestaurant = { id: string; name: string; cuisine: string };

/** GET /api/cart body — an empty cart is a valid state, never a 404. */
export type CartSummary = {
  restaurant: CartRestaurant | null;
  lines: PublicCartLine[];
  totalPiastres: number;
};

/** Full order domain entity (repository-facing). */
export type Order = {
  id: string; // UUID (constitution)
  reference: string; // ORD-XXXXXXXX, display-only (research D6)
  userId: string;
  restaurantId: string;
  restaurantName: string; // snapshot at placement (SC-004)
  status: OrderStatus;
  deliveryAddress: string;
  deliveryPhone: string;
  paymentMethod: PaymentMethod;
  paymentState: PaymentState;
  /** Stripe payment_intent id when card+paid; null for COD. */
  paymentReference: string | null;
  idempotencyKey: string | null;
  totalPiastres: number;
  placedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

/** snake_case row as Postgres (via Knex) returns it. */
export type OrderRow = {
  id: string;
  reference: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  delivery_address: string;
  delivery_phone: string;
  payment_method: PaymentMethod;
  payment_state: PaymentState;
  payment_reference: string | null;
  idempotency_key: string | null;
  total_piastres: number;
  placed_at: Date;
  created_at: Date;
  updated_at: Date;
};

export function mapOrderRow(row: OrderRow): Order {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    status: row.status,
    deliveryAddress: row.delivery_address,
    deliveryPhone: row.delivery_phone,
    paymentMethod: row.payment_method,
    paymentState: row.payment_state,
    paymentReference: row.payment_reference,
    idempotencyKey: row.idempotency_key,
    totalPiastres: row.total_piastres,
    placedAt: new Date(row.placed_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** Full order-line domain entity (repository-facing) — immutable snapshot. */
export type OrderLine = {
  id: string;
  orderId: string;
  dishId: string;
  dishName: string;
  unitPricePiastres: number;
  quantity: number;
  lineTotalPiastres: number;
};

/** snake_case row as Postgres (via Knex) returns it. */
export type OrderLineRow = {
  id: string;
  order_id: string;
  dish_id: string;
  dish_name: string;
  unit_piastres: number;
  quantity: number;
  line_total_piastres: number;
};

export function mapOrderLineRow(row: OrderLineRow): OrderLine {
  return {
    id: row.id,
    orderId: row.order_id,
    dishId: row.dish_id,
    dishName: row.dish_name,
    unitPricePiastres: row.unit_piastres,
    quantity: row.quantity,
    lineTotalPiastres: row.line_total_piastres,
  };
}

/** Order line as exposed (contracts/ordering-api.md). */
export type PublicOrderLine = {
  dishId: string;
  dishName: string;
  unitPricePiastres: number;
  quantity: number;
  lineTotalPiastres: number;
};

/** Order as exposed — snapshots, never recomputed. */
export type PublicOrder = {
  id: string;
  reference: string;
  restaurant: { id: string; name: string };
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentState: PaymentState;
  paymentReference: string | null;
  deliveryAddress: string;
  deliveryPhone: string;
  totalPiastres: number;
  placedAt: string; // ISO timestamp (contract example)
  lines: PublicOrderLine[];
};

export function toPublicOrder(order: Order, lines: OrderLine[]): PublicOrder {
  return {
    id: order.id,
    reference: order.reference,
    restaurant: { id: order.restaurantId, name: order.restaurantName },
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentState: order.paymentState,
    paymentReference: order.paymentReference,
    deliveryAddress: order.deliveryAddress,
    deliveryPhone: order.deliveryPhone,
    totalPiastres: order.totalPiastres,
    placedAt: order.placedAt.toISOString(),
    lines: lines.map((line) => ({
      dishId: line.dishId,
      dishName: line.dishName,
      unitPricePiastres: line.unitPricePiastres,
      quantity: line.quantity,
      lineTotalPiastres: line.lineTotalPiastres,
    })),
  };
}
