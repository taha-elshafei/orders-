/**
 * Integration tests: GET /api/restaurants (US1, T009) — TDD: written BEFORE
 * the implementation; must FAIL first. Runs against the real Express app and
 * the real orders_test database (supertest), per contracts/catalog-api.md.
 * Browsing is anonymous — no auth material of any kind.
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
type RestaurantListBody = {
  restaurants: {
    id: string;
    name: string;
    cuisine: string;
    description: string;
    imageUrl: string | null;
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

async function insertRestaurant(input: {
  id: string;
  name: string;
  isActive?: boolean;
  imageUrl?: string | null;
}): Promise<void> {
  await db('restaurants').insert({
    id: input.id,
    name: input.name,
    cuisine: 'Test Cuisine',
    description: `Description of ${input.name}`,
    image_url: input.imageUrl ?? null,
    is_active: input.isActive ?? true,
  });
}

describe('GET /api/restaurants', () => {
  it('lists active restaurants anonymously with the exact contract shape (FR-001/FR-003)', async () => {
    await insertRestaurant({ id: 'dddddddd-1111-4111-8111-111111111111', name: 'Cairo Grill' });
    await insertRestaurant({ id: 'dddddddd-2222-4222-8222-222222222222', name: 'Baladi House' });

    // No Authorization header, no cookies — anonymous by design.
    const res = await request(app).get('/api/restaurants');

    expect(res.status).toBe(200);
    const body = res.body as RestaurantListBody;
    expect(body.restaurants).toHaveLength(2);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(20);
    expect(body.total).toBe(2);
    const first = body.restaurants[0] as Record<string, unknown>;
    expect(Object.keys(first).sort()).toEqual(['cuisine', 'description', 'id', 'imageUrl', 'name']);
    expect(first.name).toBe('Baladi House'); // ordered by name
  });

  it('returns the restaurant photo path when one is set', async () => {
    await insertRestaurant({
      id: 'dddddddd-5555-4555-8555-555555555555',
      name: 'Photo Place',
      imageUrl: '/images/restaurants/photo-place.jpg',
    });

    const res = await request(app).get('/api/restaurants');

    expect(res.status).toBe(200);
    const body = res.body as RestaurantListBody;
    expect(body.restaurants[0]?.imageUrl).toBe('/images/restaurants/photo-place.jpg');
  });

  it('never returns inactive restaurants (FR-002)', async () => {
    await insertRestaurant({ id: 'dddddddd-3333-4333-8333-333333333333', name: 'Open Place' });
    await insertRestaurant({
      id: 'dddddddd-4444-4444-8444-444444444444',
      name: 'Closed Place',
      isActive: false,
    });

    const res = await request(app).get('/api/restaurants');

    expect(res.status).toBe(200);
    const body = res.body as RestaurantListBody;
    expect(body.restaurants.map((r) => r.name)).toEqual(['Open Place']);
    expect(body.total).toBe(1);
  });

  it('honors page/pageSize and clamps out-of-range values instead of erroring', async () => {
    await insertRestaurant({ id: 'dddddddd-5555-4555-8555-555555555555', name: 'A' });
    await insertRestaurant({ id: 'dddddddd-6666-4666-8666-666666666666', name: 'B' });

    const paged = await request(app).get('/api/restaurants?page=2&pageSize=1');
    expect(paged.status).toBe(200);
    const pagedBody = paged.body as RestaurantListBody;
    expect(pagedBody.restaurants.map((r) => r.name)).toEqual(['B']);
    expect(pagedBody.page).toBe(2);
    expect(pagedBody.pageSize).toBe(1);
    expect(pagedBody.total).toBe(2);

    // Non-numeric page + oversized pageSize → clamped/defaulted, still 200.
    const clamped = await request(app).get('/api/restaurants?page=abc&pageSize=999');
    expect(clamped.status).toBe(200);
    const clampedBody = clamped.body as RestaurantListBody;
    expect(clampedBody.page).toBe(1);
    expect(clampedBody.pageSize).toBe(50);
    expect(clampedBody.total).toBe(2);
  });

  it('returns an empty list with total 0 for an empty catalog (browse-able, not an error)', async () => {
    const res = await request(app).get('/api/restaurants');

    expect(res.status).toBe(200);
    const body = res.body as RestaurantListBody;
    expect(body.restaurants).toEqual([]);
    expect(body.total).toBe(0);
    // Not an error envelope.
    expect((res.body as ApiErrorBody).error).toBeUndefined();
  });
});
