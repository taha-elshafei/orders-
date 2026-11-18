/**
 * Integration tests: cart endpoints (T011 US1) — TDD: written BEFORE the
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
type CartLineBody = {
  dishId: string;
  name: string;
  unitPricePiastres: number;
  quantity: number;
  lineTotalPiastres: number;
};
type CartBody = {
  cart: {
    restaurant: { id: string; name: string; cuisine: string } | null;
    lines: CartLineBody[];
    totalPiastres: number;
  };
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

const RESTAURANT_PREFIX = 'bbbb0000-0000-4000-8000-0000000000';
const CATEGORY_PREFIX = 'bbbb0000-0000-4000-8000-00000000c0';
const ITEM_PREFIX = 'bbbb0000-0000-4000-8000-00000000d0';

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
    price_piastres: input.pricePiastres ?? 5000,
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

describe('GET /api/cart', () => {
  it('returns an EMPTY summary for a fresh user — 200, never 404 (FR-004)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const res = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.restaurant).toBeNull();
    expect(body.cart.lines).toEqual([]);
    expect(body.cart.totalPiastres).toBe(0);
  });

  it('401 AUTH_TOKEN_REQUIRED without a bearer token (guard on everything)', async () => {
    const res = await request(app).get('/api/cart');

    expect(res.status).toBe(401);
    expect((res.body as ApiErrorBody).error.code).toBe('AUTH_TOKEN_REQUIRED');
  });
});

describe('POST /api/cart/lines', () => {
  it('adds a dish and returns the PRICED cart — current menu price (FR-001/FR-006)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
    });

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 2 });

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.restaurant?.id).toBe(restaurantId);
    expect(body.cart.restaurant?.name).toBe('Cairo Grill');
    expect(body.cart.lines).toHaveLength(1);
    expect(body.cart.lines[0]).toEqual({
      dishId,
      name: 'Koshary Plate',
      unitPricePiastres: 5500,
      quantity: 2,
      lineTotalPiastres: 11000,
    });
    expect(body.cart.totalPiastres).toBe(11000);
  });

  it('merges repeated adds into ONE line with summed quantity (FR-002)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
    });
    await addToCart(accessToken, dishId, 1);

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 2 });

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.lines).toHaveLength(1);
    expect(body.cart.lines[0]?.quantity).toBe(3);
    expect(body.cart.totalPiastres).toBe(16500);
  });

  it('401 without a bearer token', async () => {
    const res = await request(app)
      .post('/api/cart/lines')
      .send({ dishId: 'bbbb0000-9999-4999-8999-999999999999', quantity: 1 });

    expect(res.status).toBe(401);
  });

  it('404 DISH_NOT_FOUND for an unknown dish id', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId: 'bbbb0000-9999-4999-8999-999999999999', quantity: 1 });

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('DISH_NOT_FOUND');
  });

  it('404 DISH_NOT_FOUND for a dish of a DEACTIVATED restaurant', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const closed = await insertRestaurant({ index: 2, name: 'Closed Place', isActive: false });
    const categoryId = await insertCategory(closed, 2);
    const dishId = await insertItem({ index: 2, categoryId, name: 'Hidden Dish' });

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 1 });

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('DISH_NOT_FOUND');
  });

  it('409 DISH_UNAVAILABLE for an unavailable dish (refused, friendly)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Sold Out Dish',
      isAvailable: false,
    });

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 1 });

    expect(res.status).toBe(409);
    expect((res.body as ApiErrorBody).error.code).toBe('DISH_UNAVAILABLE');
  });

  it('409 CART_RESTAURANT_CONFLICT (naming the current restaurant) when adding from another restaurant (FR-003)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const cairo = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const alDente = await insertRestaurant({ index: 2, name: 'Al Dente' });
    const cairoCategory = await insertCategory(cairo, 1);
    const alDenteCategory = await insertCategory(alDente, 2);
    const koshary = await insertItem({ index: 1, categoryId: cairoCategory, name: 'Koshary Plate' });
    const pizza = await insertItem({ index: 2, categoryId: alDenteCategory, name: 'Margherita' });
    await addToCart(accessToken, koshary, 2);

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId: pizza, quantity: 1 });

    expect(res.status).toBe(409);
    const error = (res.body as ApiErrorBody).error;
    expect(error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(error.details?.[0]?.message).toContain('Cairo Grill');
    // The cart is UNCHANGED by the refused add.
    const cart = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);
    const cartBody = cart.body as CartBody;
    expect(cartBody.cart.lines).toHaveLength(1);
    expect(cartBody.cart.lines[0]?.dishId).toBe(koshary);
  });

  it('replaceRestaurant: true swaps the cart atomically (FR-003, research D4)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const cairo = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const alDente = await insertRestaurant({ index: 2, name: 'Al Dente' });
    const cairoCategory = await insertCategory(cairo, 1);
    const alDenteCategory = await insertCategory(alDente, 2);
    const koshary = await insertItem({ index: 1, categoryId: cairoCategory, name: 'Koshary Plate' });
    const pizza = await insertItem({
      index: 2,
      categoryId: alDenteCategory,
      name: 'Margherita',
      pricePiastres: 9000,
    });
    await addToCart(accessToken, koshary, 2);

    const res = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId: pizza, quantity: 1, replaceRestaurant: true });

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.restaurant?.id).toBe(alDente);
    expect(body.cart.lines).toHaveLength(1);
    expect(body.cart.lines[0]?.dishId).toBe(pizza);
    expect(body.cart.totalPiastres).toBe(9000);
  });

  it('400 VALIDATION_ERROR for a malformed body (missing dishId, bad quantity)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const missing = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ quantity: 1 });
    const badQty = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId: 'bbbb0000-0000-4000-8000-00000000d001', quantity: 'abc' });

    expect(missing.status).toBe(400);
    expect((missing.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
    expect(badQty.status).toBe(400);
  });

  it('400 VALIDATION_ERROR for an out-of-range quantity (0 / 100 — clamps are NOT silent)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const zero = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 0 });
    const hundred = await request(app)
      .post('/api/cart/lines')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ dishId, quantity: 100 });

    expect(zero.status).toBe(400);
    expect(hundred.status).toBe(400);
  });
});

describe('PATCH /api/cart/lines/:dishId', () => {
  it('sets the ABSOLUTE quantity and returns the recomputed cart (FR-005)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
    });
    await addToCart(accessToken, dishId, 1);

    const res = await request(app)
      .patch(`/api/cart/lines/${dishId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ quantity: 4 });

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.lines[0]?.quantity).toBe(4);
    expect(body.cart.lines[0]?.lineTotalPiastres).toBe(22000);
    expect(body.cart.totalPiastres).toBe(22000);
  });

  it('404 CART_LINE_NOT_FOUND for a dish not in the cart', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const res = await request(app)
      .patch(`/api/cart/lines/${dishId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ quantity: 2 });

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('CART_LINE_NOT_FOUND');
  });

  it('400 VALIDATION_ERROR for a malformed dishId or out-of-range quantity', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const badId = await request(app)
      .patch('/api/cart/lines/not-a-uuid')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ quantity: 2 });
    const badQty = await request(app)
      .patch('/api/cart/lines/bbbb0000-0000-4000-8000-00000000d001')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ quantity: 100 });

    expect(badId.status).toBe(400);
    expect(badQty.status).toBe(400);
  });
});

describe('DELETE /api/cart/lines/:dishId', () => {
  it('removes the line and returns the remaining cart (FR-005)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const koshary = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    const salad = await insertItem({ index: 2, categoryId, name: 'Baladi Salad' });
    await addToCart(accessToken, koshary, 1);
    await addToCart(accessToken, salad, 1);

    const res = await request(app)
      .delete(`/api/cart/lines/${koshary}`)
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.lines.map((l) => l.dishId)).toEqual([salad]);
    expect(body.cart.totalPiastres).toBe(5000);
  });

  it('404 CART_LINE_NOT_FOUND for a dish not in the cart', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const res = await request(app)
      .delete('/api/cart/lines/bbbb0000-0000-4000-8000-00000000d009')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('CART_LINE_NOT_FOUND');
  });
});

describe('DELETE /api/cart', () => {
  it('empties the whole cart and returns the empty summary ("start over")', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const restaurantId = await insertRestaurant({ index: 1, name: 'Cairo Grill' });
    const categoryId = await insertCategory(restaurantId, 1);
    const dishId = await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });
    await addToCart(accessToken, dishId, 3);

    const res = await request(app)
      .delete('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    const body = res.body as CartBody;
    expect(body.cart.restaurant).toBeNull();
    expect(body.cart.lines).toEqual([]);
    expect(body.cart.totalPiastres).toBe(0);
  });
});
