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
import { mapCartLineRow, type CartLine, type CartLineRow } from './order.entity.js';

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
}
