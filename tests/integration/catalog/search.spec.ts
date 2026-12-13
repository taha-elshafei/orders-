/**
 * Integration tests: GET /api/search (US3, T024) — TDD: written BEFORE the
 * implementation; must FAIL first. Real Express app + real orders_test
 * database (supertest), per contracts/catalog-api.md. Search never 404s.
 */
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createOrdersApp } from '../../../src/app/app.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';

type SearchBody = {
  restaurants: {
    id: string;
    name: string;
    cuisine: string;
    description: string;
    matchedDishNames?: string[];
  }[];
  page: number;
  pageSize: number;
  total: number;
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

const CATEGORY_PREFIX = 'aaaa0000-0000-4000-8000-0000000000';
const ITEM_PREFIX = 'aaaa0000-0000-4000-8000-00000000f0';

async function insertRestaurant(input: {
  id: string;
  name: string;
  cuisine?: string;
  isActive?: boolean;
}): Promise<string> {
  await db('restaurants').insert({
    id: input.id,
    name: input.name,
    cuisine: input.cuisine ?? 'Test Cuisine',
    description: `Description of ${input.name}`,
    is_active: input.isActive ?? true,
  });
  return input.id;
}

async function insertCategory(restaurantId: string, index: number): Promise<string> {
  const id = `${CATEGORY_PREFIX}${String(index).padStart(2, '0')}`;
  await db('menu_categories').insert({
    id,
    restaurant_id: restaurantId,
    name: `Category ${index}`,
    position: 0,
  });
  return id;
}

async function insertItem(categoryId: string, index: number, name: string): Promise<void> {
  await db('menu_items').insert({
    id: `${ITEM_PREFIX}${String(index).padStart(2, '0')}`,
    category_id: categoryId,
    name,
    description: `Description of ${name}`,
    price_piastres: 5000,
  });
}

describe('GET /api/search', () => {
  it('matches restaurant name/cuisine case-insensitively (FR-006/FR-008)', async () => {
    await insertRestaurant({ id: 'bbbb0000-1111-4111-8111-111111111111', name: 'Cairo Grill' });
    await insertRestaurant({
      id: 'bbbb0000-2222-4222-8222-222222222222',
      name: 'Al Dente',
      cuisine: 'Italian Home Cooking',
    });

    const byName = await request(app).get('/api/search?q=cairo%20GRILL');
    expect(byName.status).toBe(200);
    const nameBody = byName.body as SearchBody;
    expect(nameBody.restaurants.map((r) => r.name)).toEqual(['Cairo Grill']);
    expect(nameBody.total).toBe(1);

    const byCuisine = await request(app).get('/api/search?q=italian');
    expect(byCuisine.status).toBe(200);
    expect((byCuisine.body as SearchBody).restaurants.map((r) => r.name)).toEqual(['Al Dente']);
  });

  it('a dish-name match surfaces the serving restaurant with matchedDishNames (FR-007)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'bbbb0000-3333-4333-8333-333333333333',
      name: 'Unrelated Name',
    });
    const categoryId = await insertCategory(restaurantId, 1);
    await insertItem(categoryId, 1, 'Koshary Plate');

    const res = await request(app).get('/api/search?q=KOSHARY');

    expect(res.status).toBe(200);
    const body = res.body as SearchBody;
    expect(body.restaurants).toHaveLength(1);
    expect(body.restaurants[0]?.name).toBe('Unrelated Name');
    expect(body.restaurants[0]?.matchedDishNames).toEqual(['Koshary Plate']);
  });

  it('does NOT include matchedDishNames for a name-only match', async () => {
    await insertRestaurant({ id: 'bbbb0000-4444-4444-8444-444444444444', name: 'Cairo Grill' });

    const res = await request(app).get('/api/search?q=cairo');

    const body = res.body as SearchBody;
    expect(body.restaurants[0]?.matchedDishNames).toBeUndefined();
    expect(Object.keys(body.restaurants[0] ?? {}).sort()).toEqual([
      'cuisine',
      'description',
      'id',
      'imageUrl',
      'name',
    ]);
  });

  it('returns 200 with an empty list + total 0 for no matches — never an error (FR-009)', async () => {
    await insertRestaurant({ id: 'bbbb0000-5555-4555-8555-555555555555', name: 'Cairo Grill' });

    const res = await request(app).get('/api/search?q=zzzzz');

    expect(res.status).toBe(200);
    const body = res.body as SearchBody;
    expect(body.restaurants).toEqual([]);
    expect(body.total).toBe(0);
  });

  it('missing/empty q behaves like browse-all with paging context', async () => {
    await insertRestaurant({ id: 'bbbb0000-6666-4666-8666-666666666666', name: 'Open A' });
    await insertRestaurant({ id: 'bbbb0000-7777-4777-8777-777777777777', name: 'Open B' });

    const res = await request(app).get('/api/search?page=2&pageSize=1');

    expect(res.status).toBe(200);
    const body = res.body as SearchBody;
    expect(body.restaurants.map((r) => r.name)).toEqual(['Open B']);
    expect(body.page).toBe(2);
    expect(body.pageSize).toBe(1);
    expect(body.total).toBe(2);
  });

  it('clamps an oversized q instead of rejecting it (spec edge case)', async () => {
    const oversized = 'a'.repeat(200);
    const res = await request(app).get(`/api/search?q=${oversized}`);

    expect(res.status).toBe(200);
    expect((res.body as SearchBody).total).toBe(0); // no 'aaaa…' restaurant — clamped search ran
  });

  it('never returns deactivated restaurants in search (FR-002)', async () => {
    await insertRestaurant({
      id: 'bbbb0000-8888-4888-8888-888888888888',
      name: 'Cairo Closed',
      isActive: false,
    });

    const res = await request(app).get('/api/search?q=cairo');

    expect(res.status).toBe(200);
    expect((res.body as SearchBody).restaurants).toEqual([]);
  });
});
