/**
 * Integration tests: GET /api/dishes/:id (US4, T030) — TDD: written BEFORE
 * the implementation; must FAIL first. Real Express app + real orders_test
 * database (supertest), per contracts/catalog-api.md.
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
type DishBody = {
  dish: {
    id: string;
    categoryId: string;
    name: string;
    description: string;
    pricePiastres: number;
    isAvailable: boolean;
  };
  restaurant: { id: string; name: string; cuisine: string };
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

const CATEGORY_PREFIX = 'dddd0000-0000-4000-8000-0000000000';
const ITEM_PREFIX = 'dddd0000-0000-4000-8000-00000000f0';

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

describe('GET /api/dishes/:id', () => {
  it('returns the dish with its parent restaurant anonymously (FR-003, R7)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'dddd0000-1111-4111-8111-111111111111',
      name: 'Cairo Grill',
    });
    const categoryId = await insertCategory({
      index: 1,
      restaurantId,
      name: 'Main Dishes',
      position: 0,
    });
    const dishId = await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
      isAvailable: false,
    });

    const res = await request(app).get(`/api/dishes/${dishId}`);

    expect(res.status).toBe(200);
    const body = res.body as DishBody;
    expect(Object.keys(body.dish).sort()).toEqual([
      'categoryId',
      'description',
      'id',
      'imageUrl',
      'isAvailable',
      'name',
      'pricePiastres',
    ]);
    expect(body.dish.name).toBe('Koshary Plate');
    expect(body.dish.categoryId).toBe(categoryId);
    expect(body.dish.pricePiastres).toBe(5500); // integer piastres (R4)
    expect(body.dish.isAvailable).toBe(false); // availability included (FR-005)
    // Parent restaurant — slim shape per contract (id, name, cuisine).
    expect(Object.keys(body.restaurant).sort()).toEqual(['cuisine', 'id', 'name']);
    expect(body.restaurant.id).toBe(restaurantId);
    expect(body.restaurant.name).toBe('Cairo Grill');
  });

  it('404 DISH_NOT_FOUND for an unknown dish id', async () => {
    const res = await request(app).get(
      '/api/dishes/dddd0000-9999-4999-8999-999999999999',
    );

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('DISH_NOT_FOUND');
  });

  it('404 DISH_NOT_FOUND for a dish of a DEACTIVATED restaurant (FR-002)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'dddd0000-2222-4222-8222-222222222222',
      name: 'Closed Place',
      isActive: false,
    });
    const categoryId = await insertCategory({
      index: 2,
      restaurantId,
      name: 'Mains',
      position: 0,
    });
    const dishId = await insertItem({ index: 2, categoryId, name: 'Hidden Dish' });

    const res = await request(app).get(`/api/dishes/${dishId}`);

    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe('DISH_NOT_FOUND');
  });

  it('400 VALIDATION_ERROR for a malformed (non-UUID) id', async () => {
    const res = await request(app).get('/api/dishes/not-a-uuid');

    expect(res.status).toBe(400);
    expect((res.body as ApiErrorBody).error.code).toBe('VALIDATION_ERROR');
  });
});
