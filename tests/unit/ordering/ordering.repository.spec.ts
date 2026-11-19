/**
 * Repository tests: OrderingRepository (T010 US1) — TDD: written BEFORE the
 * implementation; must FAIL first. Runs against the real orders_test
 * PostgreSQL database (constitution VII), never a fake.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OrderingRepository, generateOrderReference } from '../../../src/app/modules/ordering/ordering.repository.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';
import type { Db } from '../../../src/lib/db/db.js';

let db: Db;
let repository: OrderingRepository;

beforeAll(async () => {
  db = await createTestDb(buildTestConfig());
  repository = new OrderingRepository(db);
});

beforeEach(async () => {
  // cart_lines cascade from BOTH users and menu_items — truncate both roots.
  await db.raw('TRUNCATE users, restaurants CASCADE');
});

afterAll(async () => {
  await closeDb(db);
});

const USER_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const USER_B = 'aaaaaaaa-0000-4000-8000-000000000002';
const RESTAURANT_PREFIX = 'aaaaaaa0-0000-4000-8000-0000000000';
const CATEGORY_PREFIX = 'aaaaaaa0-0000-4000-8000-00000000c0';
const ITEM_PREFIX = 'aaaaaaa0-0000-4000-8000-00000000d0';

async function insertUser(id: string): Promise<string> {
  await db('users').insert({
    id,
    name: `User ${id.slice(-4)}`,
    email: `user-${id.slice(-4)}@test.local`,
    password_hash: 'test-hash',
    role: 'customer',
  });
  return id;
}

async function insertRestaurant(index: number, name: string): Promise<string> {
  const id = `${RESTAURANT_PREFIX}${String(index).padStart(2, '0')}`;
  await db('restaurants').insert({
    id,
    name,
    cuisine: 'Test Cuisine',
    description: `Description of ${name}`,
  });
  return id;
}

async function insertCategory(restaurantId: string, index: number): Promise<string> {
  const id = `${CATEGORY_PREFIX}${String(index).padStart(2, '0')}`;
  await db('menu_categories').insert({
    id,
    restaurant_id: restaurantId,
    name: 'Mains',
    position: 0,
  });
  return id;
}

async function insertItem(input: {
  index: number;
  categoryId: string;
  name: string;
}): Promise<string> {
  const id = `${ITEM_PREFIX}${String(input.index).padStart(2, '0')}`;
  await db('menu_items').insert({
    id,
    category_id: input.categoryId,
    name: input.name,
    description: `Description of ${input.name}`,
    price_piastres: 5000,
  });
  return id;
}

describe('OrderingRepository.addLine', () => {
  it('inserts a new cart line for the dish (FR-002)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const line = await repository.addLine(USER_A, dishId, 2);

    expect(line.dishId).toBe(dishId);
    expect(line.quantity).toBe(2);
    expect(line.userId).toBe(USER_A);
  });

  it('upserts a repeated add into ONE line with summed quantity (FR-002)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    await repository.addLine(USER_A, dishId, 2);
    await repository.addLine(USER_A, dishId, 3);

    const lines = await repository.listLines(USER_A);
    expect(lines).toHaveLength(1); // one line, not two
    expect(lines[0]?.quantity).toBe(5);
  });

  it('rejects out-of-range quantity at the DB CHECK (1–99)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    await expect(repository.addLine(USER_A, dishId, 0)).rejects.toThrowError();
    await expect(repository.addLine(USER_A, dishId, 100)).rejects.toThrowError();
  });

  it('enforces UNIQUE(user_id, dish_id) at the database level (D3)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await repository.addLine(USER_A, dishId, 1);

    // A duplicate raw insert (bypassing the upsert) must hit the unique index.
    await expect(
      db('cart_lines').insert({
        id: randomUUID(),
        user_id: USER_A,
        dish_id: dishId,
        quantity: 1,
      }),
    ).rejects.toMatchObject({ code: '23505' });
  });
});

describe('OrderingRepository.listLines', () => {
  it('returns the user lines in added order (contract: lines render add-order)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const first = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    const second = await insertItem({ index: 2, categoryId, name: 'Baladi Salad' });

    await repository.addLine(USER_A, first, 1);
    await repository.addLine(USER_A, second, 1);

    const lines = await repository.listLines(USER_A);
    expect(lines.map((l) => l.dishId)).toEqual([first, second]);
  });

  it("never returns another user's lines (ownership at the query level)", async () => {
    await insertUser(USER_A);
    await insertUser(USER_B);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    await repository.addLine(USER_A, dishId, 1);

    expect(await repository.listLines(USER_B)).toEqual([]);
  });
});

describe('OrderingRepository.setQuantity', () => {
  it('sets the absolute quantity and returns the updated line (FR-005)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await repository.addLine(USER_A, dishId, 1);

    const line = await repository.setQuantity(USER_A, dishId, 7);

    expect(line?.quantity).toBe(7);
  });

  it('returns null for a dish that is not in the cart', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const otherDish = await insertItem({ index: 2, categoryId, name: 'Baladi Salad' });

    expect(await repository.setQuantity(USER_A, otherDish, 3)).toBeNull();
  });

  it('rejects out-of-range quantity at the DB CHECK (1–99)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await repository.addLine(USER_A, dishId, 1);

    await expect(repository.setQuantity(USER_A, dishId, 0)).rejects.toThrowError();
    await expect(repository.setQuantity(USER_A, dishId, 100)).rejects.toThrowError();
  });
});

describe('OrderingRepository.removeLine', () => {
  it('deletes only the target line and reports whether it existed (FR-005)', async () => {
    await insertUser(USER_A);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const first = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    const second = await insertItem({ index: 2, categoryId, name: 'Baladi Salad' });
    await repository.addLine(USER_A, first, 1);
    await repository.addLine(USER_A, second, 1);

    expect(await repository.removeLine(USER_A, first)).toBe(true);

    const remaining = await repository.listLines(USER_A);
    expect(remaining.map((l) => l.dishId)).toEqual([second]);

    expect(await repository.removeLine(USER_A, first)).toBe(false); // already gone
  });
});

describe('OrderingRepository.clearCart', () => {
  it("empties the user's cart without touching other carts (spec edge cases)", async () => {
    await insertUser(USER_A);
    await insertUser(USER_B);
    const restaurantId = await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(restaurantId, 1);
    const first = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    const second = await insertItem({ index: 2, categoryId, name: 'Baladi Salad' });
    await repository.addLine(USER_A, first, 1);
    await repository.addLine(USER_A, second, 2);
    await repository.addLine(USER_B, first, 1);

    await repository.clearCart(USER_A);

    expect(await repository.listLines(USER_A)).toEqual([]);
    expect(await repository.listLines(USER_B)).toHaveLength(1); // B's cart intact
  });
});

describe('OrderingRepository.replaceCartWithLine (research D4)', () => {
  it('atomically swaps ALL existing lines for the single new dish', async () => {
    await insertUser(USER_A);
    const cairo = await insertRestaurant(1, 'Cairo Grill');
    const alDente = await insertRestaurant(2, 'Al Dente');
    const cairoCategory = await insertCategory(cairo, 1);
    const alDenteCategory = await insertCategory(alDente, 2);
    const koshary = await insertItem({ index: 1, categoryId: cairoCategory, name: 'Koshary Plate' });
    const pizza = await insertItem({ index: 2, categoryId: alDenteCategory, name: 'Margherita' });
    await repository.addLine(USER_A, koshary, 2);

    const line = await repository.replaceCartWithLine(USER_A, pizza, 1);

    expect(line.dishId).toBe(pizza);
    expect(line.quantity).toBe(1);

    const lines = await repository.listLines(USER_A);
    expect(lines.map((l) => l.dishId)).toEqual([pizza]); // old lines GONE
  });
});

// ── US3 (T022): order placement — snapshots, references, idempotency ────

/** A valid NewOrder input for createOrderWithLines (customize per test). */
function buildNewOrder(overrides: Partial<Parameters<
  OrderingRepository['createOrderWithLines']
>[0]> = {}): Parameters<OrderingRepository['createOrderWithLines']>[0] {
  return {
    userId: USER_A,
    restaurantId: `${RESTAURANT_PREFIX}01`,
    restaurantName: 'Cairo Grill',
    deliveryAddress: '12 Talaat Harb St, Downtown, Cairo',
    deliveryPhone: '+201234567890',
    paymentMethod: 'cash_on_delivery',
    paymentState: 'pay_on_delivery',
    paymentReference: null,
    idempotencyKey: null,
    totalPiastres: 11000,
    lines: [
      {
        dishId: `${ITEM_PREFIX}01`,
        dishName: 'Koshary Plate',
        unitPricePiastres: 5500,
        quantity: 2,
        lineTotalPiastres: 11000,
      },
    ],
    ...overrides,
  };
}

describe('OrderingRepository.createOrderWithLines (US3, T022)', () => {
  it('creates the order + SNAPSHOT lines in one call and returns the order', async () => {
    await insertUser(USER_A);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const order = await repository.createOrderWithLines(buildNewOrder());

    expect(order.reference).toMatch(/^ORD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(order.restaurantName).toBe('Cairo Grill'); // snapshot, not a join
    expect(order.status).toBe('placed');
    expect(order.paymentState).toBe('pay_on_delivery');
    expect(order.totalPiastres).toBe(11000);

    const stored = await repository.findByIdWithLines(order.id);
    expect(stored?.order.id).toBe(order.id);
    expect(stored?.lines).toHaveLength(1);
    // The SNAPSHOT columns (SC-004) — survive later menu edits.
    expect(stored?.lines[0]).toMatchObject({
      dishId: `${ITEM_PREFIX}01`,
      dishName: 'Koshary Plate',
      unitPricePiastres: 5500,
      quantity: 2,
      lineTotalPiastres: 11000,
    });
  });

  it('empties the cart in the SAME transaction (FR-012)', async () => {
    await insertUser(USER_A);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await repository.addLine(USER_A, dishId, 2);

    await repository.createOrderWithLines(buildNewOrder(), { clearCartForUser: USER_A });

    expect(await repository.listLines(USER_A)).toEqual([]);
  });

  it('keeps the cart when the caller does not ask for a clear', async () => {
    await insertUser(USER_A);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await repository.addLine(USER_A, dishId, 2);

    await repository.createOrderWithLines(buildNewOrder());

    expect(await repository.listLines(USER_A)).toHaveLength(1);
  });

  it('enforces UNIQUE(reference) / UNIQUE(payment_reference) / UNIQUE(idempotency_key) at the DB (D7)', async () => {
    await insertUser(USER_A);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const base = buildNewOrder();
    await db('orders').insert({
      id: randomUUID(),
      reference: 'ORD-TEST2345',
      user_id: base.userId,
      restaurant_id: base.restaurantId,
      restaurant_name: base.restaurantName,
      status: 'placed',
      delivery_address: base.deliveryAddress,
      delivery_phone: base.deliveryPhone,
      payment_method: 'cash_on_delivery',
      payment_state: 'pay_on_delivery',
      payment_reference: 'pi_existing_1',
      idempotency_key: 'eeeeeeee-1111-4111-8111-111111111111',
      total_piastres: 11000,
    });

    const duplicate = async (column: string, value: string): Promise<void> => {
      await expect(
        db('orders').insert({
          id: randomUUID(),
          reference: 'ORD-DIFFERENT',
          user_id: base.userId,
          restaurant_id: base.restaurantId,
          restaurant_name: base.restaurantName,
          status: 'placed',
          delivery_address: base.deliveryAddress,
          delivery_phone: base.deliveryPhone,
          payment_method: 'cash_on_delivery',
          payment_state: 'pay_on_delivery',
          payment_reference: 'pi_other_1',
          idempotency_key: null,
          total_piastres: 11000,
          [column]: value,
        }),
      ).rejects.toMatchObject({ code: '23505' });
    };

    await duplicate('reference', 'ORD-TEST2345');
    await duplicate('payment_reference', 'pi_existing_1');
    await duplicate('idempotency_key', 'eeeeeeee-1111-4111-8111-111111111111');
  });

  it('generates DISTINCT unambiguous references (research D6)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const reference = generateOrderReference();
      expect(reference).toMatch(/^ORD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
      seen.add(reference);
    }
    expect(seen.size).toBe(200); // no repeats across 200 draws
  });
});

describe('OrderingRepository.findByIdempotencyKey / findByPaymentReference (US3, D7)', () => {
  it('finds a placed order by its idempotency key — and misses a stranger\u2019s key', async () => {
    await insertUser(USER_A);
    await insertUser(USER_B);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const key = 'eeeeeeee-2222-4222-8222-222222222222';
    const placed = await repository.createOrderWithLines(
      buildNewOrder({ idempotencyKey: key }),
    );

    // NOTE: capture first — `await lookup()?.id` would read `.id` off the
    // PROMISE (a JS precedence trap: `await (p?.id)`), always undefined.
    const found = await repository.findByIdempotencyKey(USER_A, key);
    expect(found?.id).toBe(placed.id);
    expect(await repository.findByIdempotencyKey(USER_B, key)).toBeNull(); // not theirs
    expect(
      await repository.findByIdempotencyKey(USER_A, 'eeeeeeee-3333-4333-8333-333333333333'),
    ).toBeNull();
  });

  it('finds a paid order by its payment reference (idempotent confirm, D1/D7)', async () => {
    await insertUser(USER_A);
    await insertUser(USER_B);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const placed = await repository.createOrderWithLines(
      buildNewOrder({
        paymentMethod: 'card',
        paymentState: 'paid',
        paymentReference: 'pi_test_123',
      }),
    );

    // Same JS precedence trap as above — capture the awaited row first.
    const found = await repository.findByPaymentReference(USER_A, 'pi_test_123');
    expect(found?.id).toBe(placed.id);
    expect(await repository.findByPaymentReference(USER_B, 'pi_test_123')).toBeNull();
    expect(await repository.findByPaymentReference(USER_A, 'pi_missing')).toBeNull();
  });
});

describe('OrderingRepository.listByUser (US3, FR-013)', () => {
  it('lists ONLY the caller\u2019s orders, most recent first, paged', async () => {
    await insertUser(USER_A);
    await insertUser(USER_B);
    await insertRestaurant(1, 'Cairo Grill');
    const categoryId = await insertCategory(`${RESTAURANT_PREFIX}01`, 1);
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    // Explicit placed_at values force a deterministic most-recent-first order.
    const first = await repository.createOrderWithLines(
      buildNewOrder({ totalPiastres: 1000 }),
    );
    await db('orders').update({ placed_at: new Date('2026-01-01T10:00:00Z') }).where({ id: first.id });
    const second = await repository.createOrderWithLines(
      buildNewOrder({ totalPiastres: 2000 }),
    );
    await db('orders').update({ placed_at: new Date('2026-01-02T10:00:00Z') }).where({ id: second.id });
    await repository.createOrderWithLines(
      buildNewOrder({ userId: USER_B, totalPiastres: 3000 }),
    );

    const page1 = await repository.listByUser(USER_A, 1, 1);
    expect(page1.orders.map((o) => o.id)).toEqual([second.id]); // newest first
    expect(page1.total).toBe(2);

    const page2 = await repository.listByUser(USER_A, 2, 1);
    expect(page2.orders.map((o) => o.id)).toEqual([first.id]); // the older one
  });
});

describe('OrderingRepository.findByIdWithLines (US3)', () => {
  it('returns null for an unknown order id (no existence leak)', async () => {
    expect(
      await repository.findByIdWithLines('eeeeeeee-4444-4444-8444-444444444444'),
    ).toBeNull();
  });
});
