/**
 * Integration tests: COD checkout (T023 US3) — TDD: written BEFORE the
 * implementation; must FAIL first. Real Express app + real orders_test
 * database (supertest), per contracts/ordering-api.md. Every endpoint
 * requires a signed-in customer (requireAuth).
 */
import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersApp } from '../../../src/app/app.js';
import { mailOutbox } from '../../../src/pkg/mailer/mailer.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';

type ApiErrorBody = {
  error: { code: string; message: string; details: { field: string; message: string }[] | null };
};
type OrderBody = {
  order: {
    id: string;
    reference: string;
    restaurant: { id: string; name: string };
    status: string;
    paymentMethod: string;
    paymentState: string;
    paymentReference: string | null;
    deliveryAddress: string;
    deliveryPhone: string;
    totalPiastres: number;
    placedAt: string;
    lines: {
      dishId: string;
      dishName: string;
      unitPricePiastres: number;
      quantity: number;
      lineTotalPiastres: number;
    }[];
  };
};
type CartBody = {
  cart: { restaurant: unknown; lines: { dishId: string }[]; totalPiastres: number };
};

let app: Express;
let db: Knex;

beforeAll(async () => {
  db = await createTestDb(buildTestConfig());
});

beforeEach(async () => {
  app = createOrdersApp(buildTestConfig(), { db });
  await db.raw('TRUNCATE users, restaurants CASCADE');
  mailOutbox.length = 0;
});

afterAll(async () => {
  await closeDb(db);
});

const RESTAURANT_PREFIX = 'cccc0000-0000-4000-8000-0000000000';
const CATEGORY_PREFIX = 'cccc0000-0000-4000-8000-00000000c0';
const ITEM_PREFIX = 'cccc0000-0000-4000-8000-00000000d0';
const ADDRESS = '12 Talaat Harb St, Downtown, Cairo';
const PHONE = '+201234567890';

async function registerAndLogin(email: string): Promise<{ accessToken: string; userId: string }> {
  const reg = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Test Buyer', email, password: 'passw0rd123' });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${reg.text}`);
  const link = mailOutbox[0]?.link;
  if (!link) throw new Error('verification link missing from outbox');
  const token = new URL(link).searchParams.get('token');
  if (!token) throw new Error('token missing from verification link');
  mailOutbox.length = 0;
  const verify = await request(app).post('/api/auth/verify-email').send({ token });
  if (verify.status !== 200) throw new Error(`verify failed: ${verify.status}`);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'passw0rd123' });
  if (login.status !== 200) throw new Error(`login failed: ${login.status} ${login.text}`);
  const body = login.body as { user: { id: string }; accessToken: string };
  return { accessToken: body.accessToken, userId: body.user.id };
}

async function insertRestaurant(input: {
  index: number;
  name: string;
  isActive?: boolean;
}): Promise<string> {
  const id = `${RESTAURANT_PREFIX}${String(input.index).padStart(2, '0')}`;
  await db('restaurants').insert({
    id,
    name: input.name,
    cuisine: 'Test Cuisine',
    description: `Description of ${input.name}`,
    is_active: input.isActive ?? true,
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
  pricePiastres?: number;
  isAvailable?: boolean;
}): Promise<string> {
  const id = `${ITEM_PREFIX}${String(input.index).padStart(2, '0')}`;
  await db('menu_items').insert({
    id,
    category_id: input.categoryId,
    name: input.name,
    description: `Description of ${input.name}`,
    price_piastres: input.pricePiastres ?? 5500,
    is_available: input.isAvailable ?? true,
  });
  return id;
}

async function addToCart(accessToken: string, dishId: string, quantity = 1): Promise<void> {
  const res = await request(app)
    .post('/api/cart/lines')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ dishId, quantity });
  if (res.status !== 200) throw new Error(`add to cart failed: ${res.status} ${res.text}`);
}

async function checkout(
  accessToken: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<request.Response> {
  return request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${accessToken}`)
    .set(headers)
    .send(body);
}

const COD_BODY = { deliveryAddress: ADDRESS, deliveryPhone: PHONE, paymentMethod: 'cash_on_delivery' };

describe('POST /api/orders — cash on delivery (T023, US3)', () => {
  it('places the order with SNAPSHOTS and the SERVER-COMPUTED total from CURRENT prices (D5) and empties the cart', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
    });
    await addToCart(accessToken, dishId, 2);

    // The menu price CHANGES after the add — the order must record the
    // CURRENT price, never a stale one (research D5, spec US3 scenario 4).
    await db('menu_items').update({ price_piastres: 7000 }).where({ id: dishId });

    const res = await checkout(accessToken, COD_BODY);

    expect(res.status).toBe(201);
    const body = res.body as OrderBody;
    expect(body.order.reference).toMatch(/^ORD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(body.order.restaurant).toEqual({ id: restaurantId, name: 'Cairo Grill' }); // snapshot
    expect(body.order.status).toBe('placed');
    expect(body.order.paymentMethod).toBe('cash_on_delivery');
    expect(body.order.paymentState).toBe('pay_on_delivery');
    expect(body.order.paymentReference).toBeNull();
    expect(body.order.deliveryAddress).toBe(ADDRESS);
    expect(body.order.deliveryPhone).toBe(PHONE);
    // 2 × the CURRENT 7000 — server-computed (D5), not the add-time 5500.
    expect(body.order.totalPiastres).toBe(14000);
    expect(body.order.lines).toEqual([
      {
        dishId,
        dishName: 'Koshary Plate',
        unitPricePiastres: 7000,
        quantity: 2,
        lineTotalPiastres: 14000,
      },
    ]);
    expect(new Date(body.order.placedAt).getTime()).not.toBeNaN();

    // FR-012: the cart is emptied in the same transaction.
    const cart = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);
    const cartBody = cart.body as CartBody;
    expect(cartBody.cart.lines).toEqual([]);
    expect(cartBody.cart.totalPiastres).toBe(0);
  });

  it('replays the SAME order (200) for a repeated Idempotency-Key — no duplicate (FR-011)', async () => {
    const { accessToken, userId } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await addToCart(accessToken, dishId, 1);
    const key = 'dddddddd-1111-4111-8111-111111111111';

    const first = await checkout(accessToken, COD_BODY, { 'Idempotency-Key': key });
    const replay = await checkout(accessToken, COD_BODY, { 'Idempotency-Key': key });

    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect((replay.body as OrderBody).order.id).toBe((first.body as OrderBody).order.id);

    const rows = await db('orders').where({ user_id: userId }).select();
    expect(rows).toHaveLength(1); // ONE order row, ever
  });

  it('409 EMPTY_CART for an empty cart (friendly, never a raw error)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const res = await checkout(accessToken, COD_BODY);

    expect(res.status).toBe(409);
    expect((res.body as ApiErrorBody).error.code).toBe('EMPTY_CART');
  });

  it('409 DISH_UNAVAILABLE when a cart line became unavailable — details NAME the line (FR-007)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await addToCart(accessToken, dishId, 1);
    await db('menu_items').update({ is_available: false }).where({ id: dishId });

    const res = await checkout(accessToken, COD_BODY);

    expect(res.status).toBe(409);
    const error = (res.body as ApiErrorBody).error;
    expect(error.code).toBe('DISH_UNAVAILABLE');
    expect(error.details?.some((d) => d.message.includes('Koshary Plate'))).toBe(true);
    // The cart is preserved for fixing (remove the line and continue).
    const cart = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);
    expect((cart.body as CartBody).cart.lines).toHaveLength(1);
  });

  it('409 RESTAURANT_DEACTIVATED when the restaurant closed after the add', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await addToCart(accessToken, dishId, 1);
    await db('restaurants').update({ is_active: false }).where({ id: restaurantId });

    const res = await checkout(accessToken, COD_BODY);

    expect(res.status).toBe(409);
    expect((res.body as ApiErrorBody).error.code).toBe('RESTAURANT_DEACTIVATED');
  });

  it('400 VALIDATION_ERROR with FIELD DETAILS for a short address / bad phone (FR-008)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const shortAddress = await checkout(accessToken, {
      deliveryAddress: 'x',
      deliveryPhone: PHONE,
      paymentMethod: 'cash_on_delivery',
    });
    const badPhone = await checkout(accessToken, {
      deliveryAddress: ADDRESS,
      deliveryPhone: 'phone@with$bad!chars',
      paymentMethod: 'cash_on_delivery',
    });
    const badMethod = await checkout(accessToken, {
      deliveryAddress: ADDRESS,
      deliveryPhone: PHONE,
      paymentMethod: 'bitcoin',
    });

    expect(shortAddress.status).toBe(400);
    expect((shortAddress.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
    expect((shortAddress.body as ApiErrorBody).error.details?.some((d) => d.field === 'deliveryAddress')).toBe(true);
    expect(badPhone.status).toBe(400);
    expect(badMethod.status).toBe(400);
  });

  it('401 without a bearer token (guard on everything)', async () => {
    const res = await request(app).post('/api/orders').send(COD_BODY);

    expect(res.status).toBe(401);
  });
});
