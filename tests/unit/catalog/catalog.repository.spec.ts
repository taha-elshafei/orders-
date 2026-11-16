/**
 * Repository tests: CatalogRepository.listRestaurants (T008) — TDD: written
 * BEFORE the implementation; must FAIL first. Runs against the real
 * orders_test PostgreSQL database (constitution VII), never a fake.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CatalogRepository } from '../../../src/app/modules/catalog/catalog.repository.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePagingQuery,
} from '../../../src/app/modules/catalog/catalog.dto.js';
import { buildTestConfig, closeDb, createTestDb } from '../../helpers/test-env.js';
import type { Db } from '../../../src/lib/db/db.js';

let db: Db;
let repository: CatalogRepository;

beforeAll(async () => {
  db = await createTestDb(buildTestConfig());
  repository = new CatalogRepository(db);
});

beforeEach(async () => {
  // Catalog tables are independent of users — truncate the whole subtree.
  await db.raw('TRUNCATE restaurants CASCADE');
});

afterAll(async () => {
  await closeDb(db);
});

async function insertRestaurant(input: {
  id: string;
  name: string;
  isActive?: boolean;
}): Promise<void> {
  await db('restaurants').insert({
    id: input.id,
    name: input.name,
    cuisine: 'Test Cuisine',
    description: `Description of ${input.name}`,
    is_active: input.isActive ?? true,
  });
}

describe('CatalogRepository.listRestaurants', () => {
  it('returns only ACTIVE restaurants ordered by name (FR-001/FR-002)', async () => {
    await insertRestaurant({ id: 'cccccccc-1111-4111-8111-111111111111', name: 'Cairo Grill' });
    await insertRestaurant({
      id: 'cccccccc-2222-4222-8222-222222222222',
      name: 'Al Dente',
      isActive: false, // must be invisible
    });
    await insertRestaurant({ id: 'cccccccc-3333-4333-8333-333333333333', name: 'Baladi House' });

    const result = await repository.listRestaurants({ page: 1, pageSize: 20 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['Baladi House', 'Cairo Grill']);
    expect(result.restaurants.every((r) => r.isActive)).toBe(true);
    expect(result.total).toBe(2);
  });

  it('paginates with correct page/pageSize/total context (FR-012)', async () => {
    await insertRestaurant({ id: 'cccccccc-4444-4444-8444-444444444444', name: 'C' });
    await insertRestaurant({ id: 'cccccccc-5555-4555-8555-555555555555', name: 'A' });
    await insertRestaurant({ id: 'cccccccc-6666-4666-8666-666666666666', name: 'B' });

    const result = await repository.listRestaurants({ page: 2, pageSize: 1 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['B']);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(1);
    expect(result.total).toBe(3);
  });

  it('returns an empty page beyond the last with the correct total (edge case)', async () => {
    await insertRestaurant({ id: 'cccccccc-7777-4777-8777-777777777777', name: 'Only One' });

    const result = await repository.listRestaurants({ page: 5, pageSize: 20 });

    expect(result.restaurants).toEqual([]);
    expect(result.page).toBe(5);
    expect(result.pageSize).toBe(20);
    expect(result.total).toBe(1);
  });

  it('returns an empty result for an empty catalog (browse-able, not an error)', async () => {
    const result = await repository.listRestaurants({ page: 1, pageSize: 20 });

    expect(result.restaurants).toEqual([]);
    expect(result.total).toBe(0);
  });
});

describe('parsePagingQuery clamping (US1 contract, research R2)', () => {
  it('defaults to page=1 and pageSize=20', () => {
    expect(parsePagingQuery({})).toEqual({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it('clamps pageSize into [1, 50] — out-of-range is never an error', () => {
    expect(parsePagingQuery({ pageSize: '0' }).pageSize).toBe(1);
    expect(parsePagingQuery({ pageSize: '999' }).pageSize).toBe(MAX_PAGE_SIZE);
    expect(parsePagingQuery({ pageSize: '3' }).pageSize).toBe(3);
  });

  it('falls back on non-numeric input and clamps page below 1', () => {
    expect(parsePagingQuery({ page: 'abc', pageSize: 'xyz' })).toEqual({
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
    });
    expect(parsePagingQuery({ page: '-3' }).page).toBe(1);
    expect(parsePagingQuery({ page: '2' }).page).toBe(2);
  });
});
