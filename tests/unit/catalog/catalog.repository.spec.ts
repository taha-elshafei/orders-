/**
 * Repository tests: CatalogRepository (T008 US1 + T016 US2 + T023 US3 +
 * T029 US4) — TDD: written BEFORE the implementation; must FAIL first.
 * Runs against the real orders_test PostgreSQL database (constitution VII),
 * never a fake.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CatalogRepository } from '../../../src/app/modules/catalog/catalog.repository.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_SEARCH_LENGTH,
  parsePagingQuery,
  parseSearchTerm,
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

const CATEGORY_PREFIX = 'ccccccc0-0000-4000-8000-0000000000';
const ITEM_PREFIX = 'ccccccc0-0000-4000-8000-00000000d0';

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

describe('CatalogRepository.search (US3, research R1/R5)', () => {
  it('matches restaurant NAME case-insensitively (FR-006)', async () => {
    await insertRestaurant({ id: '77770000-1111-4111-8111-111111111111', name: 'Cairo Grill' });
    await insertRestaurant({ id: '77770000-2222-4222-8222-222222222222', name: 'Al Dente' });

    const result = await repository.search('CAIRO', { page: 1, pageSize: 20 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['Cairo Grill']);
    expect(result.total).toBe(1);
    // Name match alone does NOT claim dish matches.
    expect(result.restaurants[0]?.matchedDishNames).toBeUndefined();
  });

  it('matches CUISINE case-insensitively (FR-006)', async () => {
    const id = await insertRestaurant({ id: '77770000-3333-4333-8333-333333333333', name: 'Baladi House' });
    await db('restaurants').where({ id }).update({ cuisine: 'Egyptian Street Food' });

    const result = await repository.search('street FOOD', { page: 1, pageSize: 20 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['Baladi House']);
  });

  it('resolves a DISH-name match to its serving restaurant with matchedDishNames (FR-007)', async () => {
    const restaurantId = await insertRestaurant({
      id: '77770000-4444-4444-8444-444444444444',
      name: 'Unrelated Name',
    });
    const categoryId = await insertCategory({ index: 1, restaurantId, name: 'Mains', position: 0 });
    await insertItem({ index: 1, categoryId, name: 'Koshary Plate' });

    const result = await repository.search('koshary', { page: 1, pageSize: 20 });

    expect(result.restaurants).toHaveLength(1);
    expect(result.restaurants[0]?.name).toBe('Unrelated Name');
    expect(result.restaurants[0]?.matchedDishNames).toEqual(['Koshary Plate']);
  });

  it('DEDUPES a restaurant matching both name and dish — matchedDishNames retained', async () => {
    const restaurantId = await insertRestaurant({
      id: '77770000-5555-4555-8555-555555555555',
      name: 'Koshary House',
    });
    const categoryId = await insertCategory({ index: 2, restaurantId, name: 'Mains', position: 0 });
    await insertItem({ index: 2, categoryId, name: 'Koshary Plate' });
    await insertItem({ index: 3, categoryId, name: 'Koshary Deluxe' });

    const result = await repository.search('koshary', { page: 1, pageSize: 20 });

    expect(result.restaurants).toHaveLength(1); // once, not twice
    expect(result.restaurants[0]?.matchedDishNames?.sort()).toEqual([
      'Koshary Deluxe',
      'Koshary Plate',
    ]);
    expect(result.total).toBe(1);
  });

  it('treats an empty/missing term as browse-all (spec edge case)', async () => {
    await insertRestaurant({ id: '77770000-6666-4666-8666-666666666666', name: 'Open A' });
    await insertRestaurant({ id: '77770000-7777-4777-8777-777777777777', name: 'Open B' });

    const result = await repository.search('', { page: 1, pageSize: 20 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['Open A', 'Open B']);
    expect(result.total).toBe(2);
  });

  it('never returns inactive restaurants in search (FR-002)', async () => {
    await insertRestaurant({
      id: '77770000-8888-4888-8888-888888888888',
      name: 'Cairo Closed',
      isActive: false,
    });

    const result = await repository.search('cairo', { page: 1, pageSize: 20 });

    expect(result.restaurants).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('applies paging with correct context', async () => {
    await insertRestaurant({ id: '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Cairo Alpha' });
    await insertRestaurant({ id: '77770000-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Cairo Beta' });
    await insertRestaurant({ id: '77770000-cccc-4ccc-8ccc-cccccccccccc', name: 'Cairo Gamma' });

    const result = await repository.search('cairo', { page: 2, pageSize: 1 });

    expect(result.restaurants.map((r) => r.name)).toEqual(['Cairo Beta']);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(1);
    expect(result.total).toBe(3);
  });
});

describe('parseSearchTerm (US3 contract)', () => {
  it('returns undefined for missing/whitespace-only terms (browse-all)', () => {
    expect(parseSearchTerm({})).toBeUndefined();
    expect(parseSearchTerm({ q: '   ' })).toBeUndefined();
  });

  it('trims and clamps oversized terms to 100 chars — never rejects (spec edge case)', () => {
    expect(parseSearchTerm({ q: '  pizza  ' })).toBe('pizza');
    const oversized = 'a'.repeat(150);
    expect(parseSearchTerm({ q: oversized })).toBe('a'.repeat(MAX_SEARCH_LENGTH));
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

describe('CatalogRepository.findRestaurantById (US2)', () => {
  it('returns an ACTIVE restaurant by id', async () => {
    const id = await insertRestaurant({ id: 'eeeeeeee-1111-4111-8111-111111111111', name: 'Cairo Grill' });

    const restaurant = await repository.findRestaurantById(id);

    expect(restaurant).not.toBeNull();
    expect(restaurant?.name).toBe('Cairo Grill');
    expect(restaurant?.isActive).toBe(true);
  });

  it('returns null for an INACTIVE restaurant (browsing never exposes it, FR-002)', async () => {
    const id = await insertRestaurant({
      id: 'eeeeeeee-2222-4222-8222-222222222222',
      name: 'Closed Place',
      isActive: false,
    });

    expect(await repository.findRestaurantById(id)).toBeNull();
  });

  it('returns null for an unknown id', async () => {
    expect(
      await repository.findRestaurantById('eeeeeeee-9999-4999-8999-999999999999'),
    ).toBeNull();
  });
});

describe('CatalogRepository.getMenu (US2)', () => {
  it('returns categories ordered by position with items ordered by name; unavailable items INCLUDED', async () => {
    const restaurantId = await insertRestaurant({
      id: 'eeeeeeee-3333-4333-8333-333333333333',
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
    await insertItem({ index: 2, categoryId: mains, name: 'Koshary', pricePiastres: 5500 });
    await insertItem({
      index: 3,
      categoryId: starters,
      name: 'Lentil Soup',
      pricePiastres: 2000,
      isAvailable: false, // visible but marked unavailable (FR-005)
    });

    const menu = await repository.getMenu(restaurantId);

    expect(menu.map((c) => c.name)).toEqual(['Starters', 'Main Dishes']);
    const startersGroup = menu[0];
    expect(startersGroup?.items.map((i) => i.name)).toEqual(['Lentil Soup']);
    expect(startersGroup?.items[0]?.isAvailable).toBe(false);
    const mainsGroup = menu[1];
    expect(mainsGroup?.items.map((i) => i.name)).toEqual(['Kofta', 'Koshary']);
    const koshary = mainsGroup?.items.find((i) => i.name === 'Koshary');
    expect(koshary?.pricePiastres).toBe(5500); // integer piastres (R4)
  });

  it('returns an empty array for a restaurant with no items (menu is empty, not an error)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'eeeeeeee-4444-4444-8444-444444444444',
      name: 'Empty Menu Place',
    });

    expect(await repository.getMenu(restaurantId)).toEqual([]);
  });

  it('never mixes items of another restaurant into the menu', async () => {
    const mine = await insertRestaurant({
      id: 'eeeeeeee-5555-4555-8555-555555555555',
      name: 'Mine',
    });
    const other = await insertRestaurant({
      id: 'eeeeeeee-6666-4666-8666-666666666666',
      name: 'Other',
    });
    const myCategory = await insertCategory({ index: 3, restaurantId: mine, name: 'Mine Only', position: 0 });
    const otherCategory = await insertCategory({ index: 4, restaurantId: other, name: 'Theirs', position: 0 });
    await insertItem({ index: 4, categoryId: myCategory, name: 'My Dish' });
    await insertItem({ index: 5, categoryId: otherCategory, name: 'Their Dish' });

    const menu = await repository.getMenu(mine);

    expect(menu).toHaveLength(1);
    expect(menu[0]?.items.map((i) => i.name)).toEqual(['My Dish']);
  });
});

describe('CatalogRepository.getDishById (US4, research R7)', () => {
  it('returns the dish with its parent restaurant joined through the category (R7)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'dddddddd-1111-4111-8111-111111111111',
      name: 'Cairo Grill',
    });
    const categoryId = await insertCategory({
      index: 1,
      restaurantId,
      name: 'Main Dishes',
      position: 0,
    });
    await insertItem({
      index: 1,
      categoryId,
      name: 'Koshary Plate',
      pricePiastres: 5500,
      isAvailable: false, // details still render, marked unavailable (FR-005)
    });
    const dishId = `${ITEM_PREFIX}01`;

    const found = await repository.getDishById(dishId);

    expect(found).not.toBeNull();
    // Dish fields — integer piastres (R4), availability included.
    expect(found?.dish.id).toBe(dishId);
    expect(found?.dish.name).toBe('Koshary Plate');
    expect(found?.dish.categoryId).toBe(categoryId);
    expect(found?.dish.pricePiastres).toBe(5500);
    expect(found?.dish.isAvailable).toBe(false);
    // Parent restaurant resolved through the category — no dish column (R7).
    expect(found?.restaurant.id).toBe(restaurantId);
    expect(found?.restaurant.name).toBe('Cairo Grill');
    expect(found?.restaurant.cuisine).toBe('Test Cuisine');
  });

  it('returns null for a dish of an INACTIVE restaurant (behaves as not found, FR-002)', async () => {
    const restaurantId = await insertRestaurant({
      id: 'dddddddd-2222-4222-8222-222222222222',
      name: 'Closed Place',
      isActive: false,
    });
    const categoryId = await insertCategory({
      index: 2,
      restaurantId,
      name: 'Mains',
      position: 0,
    });
    await insertItem({ index: 2, categoryId, name: 'Hidden Dish' });

    expect(await repository.getDishById(`${ITEM_PREFIX}02`)).toBeNull();
  });

  it('returns null for an unknown dish id', async () => {
    expect(
      await repository.getDishById('dddddddd-9999-4999-8999-999999999999'),
    ).toBeNull();
  });
});
