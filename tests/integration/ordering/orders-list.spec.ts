/**
 * Integration tests: order history (T032 US4) — TDD: written BEFORE the
 * implementation; must FAIL first. Real Express app + real orders_test
 * database (supertest), per contracts/ordering-api.md:
 *   GET /api/orders      → own orders only, most recent first, paged context
 *   GET /api/orders/:id  → full order with snapshot lines; foreign/unknown
 *                          ids are the SAME 404 (no existence leak).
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
type OrderSummary = {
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
};
type HistoryBody = {
  orders: OrderSummary[];
  page: number;
  pageSize: number;
  total: number;
};
type OrderBody = {
  order: OrderSummary & {
    lines: {
      dishId: string;
      dishName: string;
      unitPricePiastres: number;
      quantity: number;
      lineTotalPiastres: number;
    }[];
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

const RESTAURANT_PREFIX = 'dddd0000-0000-4000-8000-0000000000';
const CATEGORY_PREFIX = 'dddd0000-0000-4000-8000-00000000c0';
const ITEM_PREFIX = 'dddd0000-0000-4000-8000-00000000d0';
const ADDRESS = '12 Talaat Harb St, Downtown, Cairo';
const PHONE = '+201234567890';
const COD_BODY = { deliveryAddress: ADDRESS, deliveryPhone: PHONE, paymentMethod: 'cash_on_delivery' };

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

/** One restaurant + category + dish — enough to place COD orders. */
async function seedMenu(): Promise<{ restaurantId: string; dishId: string }> {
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

async function placeCodOrder(accessToken: string, dishId: string): Promise<string> {
  const add = await request(app)
    .post('/api/cart/lines')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ dishId, quantity: 1 });
  if (add.status !== 200) throw new Error(`add to cart failed: ${add.status} ${add.text}`);
  const res = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${accessToken}`)
    .send(COD_BODY);
  if (res.status !== 201) throw new Error(`checkout failed: ${res.status} ${res.text}`);
  return (res.body as OrderBody).order.id;
}

async function history(
  accessToken: string,
  query = '',
): Promise<{ status: number; body: HistoryBody }> {
  const res = await request(app)
    .get(`/api/orders${query}`)
    .set('Authorization', `Bearer ${accessToken}`);
  return { status: res.status, body: res.body as HistoryBody };
}

describe('GET /api/orders — my order history (T032, US4)', () => {
  it('lists ONLY the caller\u2019s orders, most recent first, as summaries without lines (FR-013)', async () => {
    const alice = await registerAndLogin('alice@example.com');
    const bob = await registerAndLogin('bob@example.com');
    const { dishId } = await seedMenu();

    const first = await placeCodOrder(alice.accessToken, dishId);
    const second = await placeCodOrder(alice.accessToken, dishId);
    await placeCodOrder(bob.accessToken, dishId);

    // Deterministic recency: force distinct placed_at values.
    await db('orders').update({ placed_at: new Date('2026-01-01T10:00:00Z') }).where({ id: first });
    await db('orders').update({ placed_at: new Date('2026-01-02T10:00:00Z') }).where({ id: second });

    const res = await history(alice.accessToken);

    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(20); // catalog default
    expect(res.body.total).toBe(2); // bob's order never leaks in
    expect(res.body.orders.map((order) => order.id)).toEqual([second, first]); // newest first

    const summary = res.body.orders[0]!;
    expect(summary.reference).toMatch(/^ORD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(summary.restaurant).toEqual({ id: `${RESTAURANT_PREFIX}01`, name: 'Cairo Grill' });
    expect(summary.status).toBe('placed');
    expect(summary.paymentState).toBe('pay_on_delivery');
    expect(summary.totalPiastres).toBe(5500);
    // Summaries stay light — the list carries no lines (contract).
    expect(summary).not.toHaveProperty('lines');
  });

  it('pages with page/pageSize and echoes the clamped context (catalog convention)', async () => {
    const alice = await registerAndLogin('alice@example.com');
    const { dishId } = await seedMenu();
    const first = await placeCodOrder(alice.accessToken, dishId);
    const second = await placeCodOrder(alice.accessToken, dishId);
    await db('orders').update({ placed_at: new Date('2026-01-01T10:00:00Z') }).where({ id: first });
    await db('orders').update({ placed_at: new Date('2026-01-02T10:00:00Z') }).where({ id: second });

    const page2 = await history(alice.accessToken, '?page=2&pageSize=1');
    expect(page2.body.orders.map((order) => order.id)).toEqual([first]); // the older one
    expect(page2.body.page).toBe(2);
    expect(page2.body.pageSize).toBe(1);
    expect(page2.body.total).toBe(2);

    // Clamped, never rejected: pageSize > 50 → 50, page 0 → 1.
    const clamped = await history(alice.accessToken, '?page=0&pageSize=999');
    expect(clamped.status).toBe(200);
    expect(clamped.body.page).toBe(1);
    expect(clamped.body.pageSize).toBe(50);
  });

  it('is a friendly empty list for a customer with no orders (spec scenario 3)', async () => {
    const alice = await registerAndLogin('alice@example.com');

    const res = await history(alice.accessToken);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ orders: [], page: 1, pageSize: 20, total: 0 });
  });

  it('401 without a bearer token', async () => {
    const res = await request(app).get('/api/orders');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/orders/:id — one of my orders (T032, US4)', () => {
  it('returns the full order with its SNAPSHOT lines', async () => {
    const alice = await registerAndLogin('alice@example.com');
    const { dishId } = await seedMenu();
    const orderId = await placeCodOrder(alice.accessToken, dishId);

    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(200);
    const order = (res.body as OrderBody).order;
    expect(order.id).toBe(orderId);
    expect(order.deliveryAddress).toBe(ADDRESS);
    expect(order.deliveryPhone).toBe(PHONE);
    expect(order.lines).toEqual([
      {
        dishId,
        dishName: 'Koshary Plate',
        unitPricePiastres: 5500,
        quantity: 1,
        lineTotalPiastres: 5500,
      },
    ]);
  });

  it('404 ORDER_NOT_FOUND for ANOTHER customer\u2019s order (no existence leak)', async () => {
    const alice = await registerAndLogin('alice@example.com');
    const bob = await registerAndLogin('bob@example.com');
    const { dishId } = await seedMenu();
    const orderId = await placeCodOrder(alice.accessToken, dishId);

    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('ORDER_NOT_FOUND');
  });

  it('404 ORDER_NOT_FOUND for an unknown order id — identical to the foreign case', async () => {
    const alice = await registerAndLogin('alice@example.com');

    const res = await request(app)
      .get('/api/orders/dddddddd-1111-4111-8111-111111111111')
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('ORDER_NOT_FOUND');
  });

  it('400 VALIDATION_ERROR for a malformed id', async () => {
    const alice = await registerAndLogin('alice@example.com');

    const res = await request(app)
      .get('/api/orders/not-a-uuid')
      .set('Authorization', `Bearer ${alice.accessToken}`);

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
    expect((res.body as ApiErrorBody).error.details?.some((d) => d.field === 'id')).toBe(true);
  });

  it('401 without a bearer token', async () => {
    const res = await request(app).get('/api/orders/dddddddd-2222-4222-8222-222222222222');
    expect(res.status).toBe(401);
  });
});
