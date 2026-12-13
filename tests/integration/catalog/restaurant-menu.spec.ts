/**
 * Integration tests: GET /api/restaurants/:id + /menu (US2, T017) — TDD:
 * written BEFORE the implementation; must FAIL first. Real Express app +
 * real orders_test database (supertest), per contracts/catalog-api.md.
 */
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createOrdersApp } from '../../../src/app/app.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';

type ApiErrorBody = {
  error: { code: string; message: string };
};
type MenuBody = {
  restaurant: { id: string; name: string; cuisine: string; description: string };
  categories: {
    id: string;
    name: string;
    items: {
      id: string;
      categoryId: string;
      name: string;
      description: string;
      pricePiastres: number;
      isAvailable: boolean;
    }[];
  }[];
};

let app: Express;
let db: Knex;

beforeAll(async () => {
  db = await createTestDb(buildTestConfig());
});

beforeEach(async () => {
  app = createOrdersApp(buildTestConfig(), { db });
  await db.raw('TRUNCATE restaurants CASCADE');
});

afterAll(async () => {
  await closeDb(db);
});

const CATEGORY_PREFIX = 'ffff0000-0000-4000-8000-0000000000';
const ITEM_PREFIX = 'ffff0000-0000-4000-8000-00000000e0';

async function insertRestaurant(input: {
  id: string;
  name: string;
  isActive?: boolean;
}): Promise<string> {
  await db('restaurants').insert({
    id: input.id,
    name: input.name,
    cuisine: 'Test Cuisine',
    description: `Description of ${input.name}`,
    is_active: input.isActive ?? true,
  });
  return input.id;
}

async function insertCategory(input: {
  index: number;
  restaurantId: string;
  name: string;
  position: number;
}): Promise<string> {
  const id = `${CATEGORY_PREFIX}${String(input.index).padStart(2, '0')}`;
  await db('menu_categories').insert({
    id,
    restaurant_id: input.restaurantId,
    name: input.name,
    position: input.position,
  });
  return id;
}

async function insertItem(input: {
  index: number;
  categoryId: string;
  name: string;
  pricePiastres?: number;
  isAvailable?: boolean;
}): Promise<void> {
  await db('menu_items').insert({
    id: `${ITEM_PREFIX}${String(input.index).padStart(2, '0')}`,
    category_id: input.categoryId,
    name: input.name,
    description: `Description of ${input.name}`,
    price_piastres: input.pricePiastres ?? 5000,
    is_available: input.isAvailable ?? true,
  });
}

describe('GET /api/restaurants/:id', () => {
  it('returns one active restaurant anonymously with the contract shape (FR-003)', async () => {
    const id = await insertRestaurant({
      id: 'ffff0000-1111-4111-8111-111111111111',
      name: 'Cairo Grill',
    });

    const res = await request(app).get(`/api/restaurants/${id}`);

    expect(res.status).toBe(200);
    const body = res.body as { restaurant: Record<string, unknown> };
    expect(Object.keys(body.restaurant).sort()).toEqual([
      'cuisine',
      'description',
      'id',
      'imageUrl',
      'name',
    ]);
    expect(body.restaurant.name).toBe('Cairo Grill');
  });

  it('404 RESTAURANT_NOT_FOUND for an unknown id', async () => {
    const res = await request(app).get(
      '/api/restaurants/ffff0000-9999-4999-8999-999999999999',
    );

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('RESTAURANT_NOT_FOUND');
  });

  it('404 RESTAURANT_NOT_FOUND for a DEACTIVATED restaurant (spec edge case)', async () => {
    const id = await insertRestaurant({
      id: 'ffff0000-2222-4222-8222-222222222222',
      name: 'Closed Place',
      isActive: false,
    });

    const res = await request(app).get(`/api/restaurants/${id}`);

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('RESTAURANT_NOT_FOUND');
  });

  it('400 VALIDATION_ERROR for a malformed (non-UUID) id', async () => {
    const res = await request(app).get('/api/restaurants/not-a-uuid');

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /api/restaurants/:id/menu', () => {
  it('returns the restaurant with its menu grouped by category (FR-004/FR-005)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'ffff0000-3333-4333-8333-333333333333',
      name: 'Cairo Grill',
    });
    const mains = await insertCategory({
      index: 1,
      restaurantId,
      name: 'Main Dishes',
      position: 1,
    });
    const starters = await insertCategory({
      index: 2,
      restaurantId,
      name: 'Starters',
      position: 0,
    });
    await insertItem({ index: 1, categoryId: mains, name: 'Kofta', pricePiastres: 9500 });
    await insertItem({
      index: 2,
      categoryId: starters,
      name: 'Lentil Soup',
      pricePiastres: 2000,
      isAvailable: false,
    });

    const res = await request(app).get(`/api/restaurants/${restaurantId}/menu`);

    expect(res.status).toBe(200);
    const body = res.body as MenuBody;
    expect(body.restaurant.id).toBe(restaurantId);
    // Categories ordered by position — Starters (0) before Main Dishes (1).
    expect(body.categories.map((c) => c.name)).toEqual(['Starters', 'Main Dishes']);
    const startersGroup = body.categories[0];
    expect(startersGroup?.items).toHaveLength(1);
    const soup = startersGroup?.items[0];
    expect(soup?.name).toBe('Lentil Soup');
    expect(soup?.pricePiastres).toBe(2000); // integer piastres
    expect(soup?.isAvailable).toBe(false); // unavailable items INCLUDED (FR-005)
    expect(soup?.categoryId).toBe(startersGroup?.id);
    const mainsGroup = body.categories[1];
    expect(mainsGroup?.items.map((i) => i.name)).toEqual(['Kofta']);
  });

  it('200 with empty categories for a restaurant with no items (not an error)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'ffff0000-4444-4444-8444-444444444444',
      name: 'Empty Menu Place',
    });

    const res = await request(app).get(`/api/restaurants/${restaurantId}/menu`);

    expect(res.status).toBe(200);
    const body = res.body as MenuBody;
    expect(body.categories).toEqual([]);
    expect(body.restaurant.name).toBe('Empty Menu Place');
  });

  it('404 RESTAURANT_NOT_FOUND for an unknown or deactivated id on the menu too', async () => {
    const unknown = await request(app).get(
      '/api/restaurants/ffff0000-8888-4888-8888-888888888888/menu',
    );
    expect(unknown.status).toBe(404);
    expect((unknown.body as ApiErrorBody).error.code).toBe('RESTAURANT_NOT_FOUND');

    const closedId = await insertRestaurant({
      id: 'ffff0000-5555-4555-8555-555555555555',
      name: 'Closed Place',
      isActive: false,
    });
    const closed = await request(app).get(`/api/restaurants/${closedId}/menu`);
    expect(closed.status).toBe(404);
    expect((closed.body as ApiErrorBody).error.code).toBe('RESTAURANT_NOT_FOUND');
  });

  it('400 VALIDATION_ERROR for a malformed id on the menu route', async () => {
    const res = await request(app).get('/api/restaurants/nope/menu');

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
  });
});
