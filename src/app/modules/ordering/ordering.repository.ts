/**
 * Ordering repository (T009 skeleton + T012 US1 cart methods) — the only
 * place the ordering tables (`cart_lines` / `orders` / `order_lines`) are
 * queried (constitution IV/I; research D8). Knex instance injection matches
 * the catalog repository style. Order-placement methods land with US3 (T026);
 * menu data comes ONLY from CatalogPublicService — never queried here.
 */
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { internalError } from '../../../lib/error/app-error.js';
import {
  mapCartLineRow,
  mapOrderLineRow,
  mapOrderRow,
  type CartLine,
  type CartLineRow,
  type Order,
  type OrderLine,
  type OrderLineRow,
  type OrderRow,
} from './order.entity.js';

/**
 * Order placement input — SNAPSHOT values are supplied by the service from
 * the CURRENT menu (research D5); money is integer piastres (D2).
 */
export type NewOrder = {
  userId: string;
  restaurantId: string;
  restaurantName: string;
  deliveryAddress: string;
  deliveryPhone: string;
  paymentMethod: Order['paymentMethod'];
  paymentState: Order['paymentState'];
  paymentReference: string | null;
  idempotencyKey: string | null;
  totalPiastres: number;
  lines: {
    dishId: string;
    dishName: string;
    unitPricePiastres: number;
    quantity: number;
    lineTotalPiastres: number;
  }[];
};

/**
 * Human reference "ORD-XXXXXXXX" (research D6, FR-012) — an UNAMBIGUOUS
 * alphabet (no 0/O/1/I) keeps phone-read-backs sane. 8 chars ≈ 2.8T space.
 */
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateOrderReference(): string {
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += REFERENCE_ALPHABET[Math.floor(Math.random() * REFERENCE_ALPHABET.length)];
  }
  return `ORD-${suffix}`;
}

export class OrderingRepository {
  constructor(private readonly db: Knex) {}

  /**
   * US1 (T012): upsert one line — a repeated add of the same dish SUMS the
   * quantity into the existing row (FR-002); UNIQUE(user_id, dish_id) is the
   * database-level home of that rule (research D3).
   */
  async addLine(userId: string, dishId: string, quantity: number): Promise<CartLine> {
    const rows = (await this.db('cart_lines')
      .insert({ id: randomUUID(), user_id: userId, dish_id: dishId, quantity })
      .onConflict(['user_id', 'dish_id'])
      .merge({
        quantity: this.db.raw('cart_lines.quantity + excluded.quantity'),
        updated_at: this.db.fn.now(),
      })
      .returning('*')) as CartLineRow[];
    const row = rows[0];
    if (!row) throw internalError('Failed to read the upserted cart line.');
    return mapCartLineRow(row);
  }

  /**
   * US1 (T012, research D4): the "replace restaurant" flow — ALL existing
   * lines deleted and the new line inserted in ONE transaction, so a failure
   * can never leave a half-cleared cart.
   */
  async replaceCartWithLine(userId: string, dishId: string, quantity: number): Promise<CartLine> {
    return this.db.transaction(async (trx) => {
      await trx('cart_lines').where({ user_id: userId }).del();
      const rows = (await trx('cart_lines')
        .insert({ id: randomUUID(), user_id: userId, dish_id: dishId, quantity })
        .returning('*')) as CartLineRow[];
      const row = rows[0];
      if (!row) throw internalError('Failed to read the inserted cart line.');
      return mapCartLineRow(row);
    });
  }

  /** US1 (T012): the user's lines in added order (contract render order). */
  async listLines(userId: string): Promise<CartLine[]> {
    const rows = (await this.db('cart_lines')
      .where({ user_id: userId })
      .orderBy('created_at')
      .orderBy('id')
      .select()) as CartLineRow[];
    return rows.map(mapCartLineRow);
  }

  /** US1 (T012): absolute quantity set; null = dish not in the cart (FR-005). */
  async setQuantity(userId: string, dishId: string, quantity: number): Promise<CartLine | null> {
    const rows = (await this.db('cart_lines')
      .where({ user_id: userId, dish_id: dishId })
      .update({ quantity, updated_at: this.db.fn.now() })
      .returning('*')) as CartLineRow[];
    const row = rows[0];
    return row ? mapCartLineRow(row) : null;
  }

  /** US1 (T012): remove one line; true = it existed (else CART_LINE_NOT_FOUND). */
  async removeLine(userId: string, dishId: string): Promise<boolean> {
    const deleted = await this.db('cart_lines')
      .where({ user_id: userId, dish_id: dishId })
      .del();
    return deleted > 0;
  }

  /** US1 (T012): empty the whole cart — the "start over" escape. */
  async clearCart(userId: string): Promise<void> {
    await this.db('cart_lines').where({ user_id: userId }).del();
  }

  // ── US3 (T026): order placement + reads ────────────────────────────────

  /**
   * Places an order: the order row + its immutable SNAPSHOT lines (+ the
   * cart clear, when asked) in ONE transaction — a failure can never leave a
   * paid session with a half-placed order (FR-012, research D4's atomicity
   * lesson applied to placement). The ORD- reference is generated here (D6).
   */
  async createOrderWithLines(
    order: NewOrder,
    opts: { clearCartForUser?: string } = {},
  ): Promise<Order> {
    return this.db.transaction(async (trx) => {
      const rows = (await trx('orders')
        .insert({
          id: randomUUID(),
          reference: generateOrderReference(),
          user_id: order.userId,
          restaurant_id: order.restaurantId,
          restaurant_name: order.restaurantName,
          status: 'placed',
          delivery_address: order.deliveryAddress,
          delivery_phone: order.deliveryPhone,
          payment_method: order.paymentMethod,
          payment_state: order.paymentState,
          payment_reference: order.paymentReference,
          idempotency_key: order.idempotencyKey,
          total_piastres: order.totalPiastres,
        })
        .returning('*')) as OrderRow[];
      const orderRow = rows[0];
      if (!orderRow) throw internalError('Failed to read the inserted order row.');

      await trx('order_lines').insert(
        order.lines.map((line) => ({
          id: randomUUID(),
          order_id: orderRow.id,
          dish_id: line.dishId,
          dish_name: line.dishName,
          unit_piastres: line.unitPricePiastres,
          quantity: line.quantity,
          line_total_piastres: line.lineTotalPiastres,
        })),
      );

      if (opts.clearCartForUser !== undefined) {
        await trx('cart_lines').where({ user_id: opts.clearCartForUser }).del();
      }

      return mapOrderRow(orderRow);
    });
  }

  /** The idempotent-placement lookup (D7) — scoped to the caller. */
  async findByIdempotencyKey(userId: string, idempotencyKey: string): Promise<Order | null> {
    const rows = (await this.db('orders')
      .where({ user_id: userId, idempotency_key: idempotencyKey })
      .first()) as OrderRow | undefined;
    return rows ? mapOrderRow(rows) : null;
  }

  /** The idempotent-confirm lookup (D7/D1) — scoped to the caller. */
  async findByPaymentReference(userId: string, paymentReference: string): Promise<Order | null> {
    const rows = (await this.db('orders')
      .where({ user_id: userId, payment_reference: paymentReference })
      .first()) as OrderRow | undefined;
    return rows ? mapOrderRow(rows) : null;
  }

  /** US4 groundwork (FR-013): the caller's orders, most recent first, paged. */
  async listByUser(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ orders: Order[]; total: number }> {
    const base = this.db('orders').where({ user_id: userId });
    const totalRow = (await base.clone().count({ total: '*' }).first()) as { total: string | number };
    const rows = (await base
      .orderBy('placed_at', 'desc')
      .orderBy('id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select()) as OrderRow[];
    return {
      orders: rows.map(mapOrderRow),
      total: Number(totalRow?.total ?? 0),
    };
  }

  /** US4 groundwork: one of the caller's orders WITH its snapshot lines. */
  async findByIdWithLines(orderId: string): Promise<{ order: Order; lines: OrderLine[] } | null> {
    const orderRow = (await this.db('orders').where({ id: orderId }).first()) as
      | OrderRow
      | undefined;
    if (!orderRow) return null;
    const lineRows = (await this.db('order_lines').where({ order_id: orderId }).select()) as OrderLineRow[];
    return { order: mapOrderRow(orderRow), lines: lineRows.map(mapOrderLineRow) };
  }
}
