/**
 * Integration tests: card checkout (T024 US3) — TDD: written BEFORE the
 * implementation; must FAIL first. Real Express app + real orders_test
 * database (supertest). The card path hits the REAL Stripe TEST-mode API
 * when STRIPE_SECRET_KEY is present and SKIPS gracefully when absent
 * (research D10 — CI stays green without third-party secrets).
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
type CheckoutBody = {
  checkout: { sessionId: string; checkoutUrl: string };
};
type CartBody = {
  cart: { restaurant: unknown; lines: { dishId: string }[]; totalPiastres: number };
};

const HAS_STRIPE =
  typeof process.env.STRIPE_SECRET_KEY === 'string' && process.env.STRIPE_SECRET_KEY.length > 0;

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

const RESTAURANT_PREFIX = 'cccc1000-0000-4000-8000-0000000000';
const CATEGORY_PREFIX = 'cccc1000-0000-4000-8000-00000000c0';
const ITEM_PREFIX = 'cccc1000-0000-4000-8000-00000000d0';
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

async function insertRestaurantWithDish(): Promise<{ restaurantId: string; dishId: string }> {
  const restaurantId = `${RESTAURANT_PREFIX}01`;
  await db('restaurants').insert({
    id: restaurantId,
    name: 'Cairo Grill',
    cuisine: 'Test Cuisine',
    description: 'Description of Cairo Grill',
  });
  await db('menu_categories').insert({
    id: `${CATEGORY_PREFIX}01`,
    restaurant_id: restaurantId,
    name: 'Mains',
    position: 0,
  });
  const dishId = `${ITEM_PREFIX}01`;
  await db('menu_items').insert({
    id: dishId,
    category_id: `${CATEGORY_PREFIX}01`,
    name: 'Koshary Plate',
    description: 'Description of Koshary Plate',
    price_piastres: 5500,
  });
  return { restaurantId, dishId };
}

async function addToCart(accessToken: string, dishId: string, quantity = 1): Promise<void> {
  const res = await request(app)
    .post('/api/cart/lines')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ dishId, quantity });
  if (res.status !== 200) throw new Error(`add to cart failed: ${res.status} ${res.text}`);
}

const CARD_BODY = { deliveryAddress: ADDRESS, deliveryPhone: PHONE, paymentMethod: 'card' };

describe('POST /api/orders — card via real Stripe test mode (T024, D10)', () => {
  it.skipIf(!HAS_STRIPE)('starts a checkout session — 202, NO order row yet (FR-015)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const { dishId } = await insertRestaurantWithDish();
    await addToCart(accessToken, dishId, 1);

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(CARD_BODY);

    expect(res.status).toBe(202);
    const body = res.body as CheckoutBody;
    expect(body.checkout.sessionId).toMatch(/^cs_test_/);
    expect(body.checkout.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    // FR-015: the order is NOT created until Stripe confirms payment.
    const rows = await db('orders').select();
    expect(rows).toEqual([]);
  });

  it.skipIf(!HAS_STRIPE)('402 PAYMENT_NOT_COMPLETED on an UNPAID real session — cart preserved (D1)', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');
    const { dishId } = await insertRestaurantWithDish();
    await addToCart(accessToken, dishId, 1);

    const start = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(CARD_BODY);
    const { sessionId } = (start.body as CheckoutBody).checkout;

    const confirm = await request(app)
      .post('/api/orders/payment-confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ sessionId });

    expect(confirm.status).toBe(402);
    expect((confirm.body as ApiErrorBody).error.code).toBe('PAYMENT_NOT_COMPLETED');

    // The cart is UNTOUCHED by a failed/abandoned payment (FR-006 card leg).
    const cart = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${accessToken}`);
    const cartBody = cart.body as CartBody;
    expect(cartBody.cart.lines).toHaveLength(1);
    expect(cartBody.cart.totalPiastres).toBe(5500);
    expect(await db('orders').select()).toEqual([]); // still no order
  });

  it.skipIf(!HAS_STRIPE)('404 PAYMENT_SESSION_NOT_FOUND for an unknown session id', async () => {
    const { accessToken } = await registerAndLogin('buyer@example.com');

    const confirm = await request(app)
      .post('/api/orders/payment-confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ sessionId: 'cs_test_does_not_exist_1234567890' });

    expect(confirm.status).toBe(404);
    expect((confirm.body as ApiErrorBody).error.code).toBe('PAYMENT_SESSION_NOT_FOUND');
  });

  it.skipIf(!HAS_STRIPE)('401 without a bearer token on payment-confirm', async () => {
    const confirm = await request(app)
      .post('/api/orders/payment-confirm')
      .send({ sessionId: 'cs_test_whatever' });

    expect(confirm.status).toBe(401);
  });
});
