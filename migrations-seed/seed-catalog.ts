/**
 * Catalog seed (T003) — the 2 starting restaurants with full menus, upserted
 * by fixed UUIDs so re-running is always safe (research R3). Content is
 * English, prices are integer piastres (research R4). Run via
 * `npm run seed:catalog` (package.json T001). Schema ownership stays with
 * migrations — this script only inserts/updates rows.
 */
import { config } from '../src/lib/config/config.js';
import { closeDb, createDb } from '../src/lib/db/db.js';
import { logger } from '../src/lib/logger/logger.js';

/* Fixed UUIDs (version 4 shape) — upsert keys for idempotency. */
const RESTAURANT_EGYPTIAN = '11111111-1111-4111-8111-111111111111';
const RESTAURANT_ITALIAN = '22222222-2222-4222-8222-222222222222';

const CATEGORY_PREFIX = 'aaaaaaaa-0000-4000-8000-00000000000';
const ITEM_PREFIX = 'bbbbbbbb-0000-4000-8000-00000000000';

type SeedCategory = {
  id: string;
  name: string;
  position: number;
  items: SeedItem[];
};

type SeedItem = {
  id: string;
  name: string;
  description: string;
  pricePiastres: number;
  isAvailable?: boolean;
};

type SeedRestaurant = {
  id: string;
  name: string;
  cuisine: string;
  description: string;
  categories: SeedCategory[];
};

const SEED: SeedRestaurant[] = [
  {
    id: RESTAURANT_EGYPTIAN,
    name: 'El Shafei Kitchen',
    cuisine: 'Egyptian',
    description: 'Homestyle Egyptian plates from local kitchens.',
    categories: [
      {
        id: `${CATEGORY_PREFIX}1`,
        name: 'Starters',
        position: 0,
        items: [
          {
            id: `${ITEM_PREFIX}1`,
            name: 'Lentil Soup',
            description: 'Warm red lentil soup with cumin and crispy bread.',
            pricePiastres: 2000,
          },
          {
            id: `${ITEM_PREFIX}2`,
            name: 'Baladi Salad',
            description: 'Tomato, cucumber, onion, and lemon dressing.',
            pricePiastres: 3500,
          },
        ],
      },
      {
        id: `${CATEGORY_PREFIX}2`,
        name: 'Main Dishes',
        position: 1,
        items: [
          {
            id: `${ITEM_PREFIX}3`,
            name: 'Koshary Plate',
            description: 'Rice, lentils, pasta, crispy onions, tomato sauce.',
            pricePiastres: 5500,
          },
          {
            id: `${ITEM_PREFIX}4`,
            name: 'Grilled Kofta',
            description: 'Minced meat skewers with tahini and baladi bread.',
            pricePiastres: 9500,
          },
          {
            id: `${ITEM_PREFIX}5`,
            name: 'Stuffed Vine Leaves',
            description: 'Vine leaves rolled with herbed rice.',
            pricePiastres: 4800,
            isAvailable: false, // visible but marked unavailable (FR-005)
          },
        ],
      },
      {
        id: `${CATEGORY_PREFIX}3`,
        name: 'Drinks',
        position: 2,
        items: [
          {
            id: `${ITEM_PREFIX}6`,
            name: 'Hibiscus Tea',
            description: 'Chilled karkadeh, lightly sweetened.',
            pricePiastres: 1500,
          },
          {
            id: `${ITEM_PREFIX}7`,
            name: 'Fresh Lemon Juice',
            description: 'Squeezed to order, served with mint.',
            pricePiastres: 1800,
          },
        ],
      },
    ],
  },
  {
    id: RESTAURANT_ITALIAN,
    name: 'Trattoria Cairo',
    cuisine: 'Italian',
    description: 'Classic pasta and pizza, Cairo style.',
    categories: [
      {
        id: `${CATEGORY_PREFIX}4`,
        name: 'Starters',
        position: 0,
        items: [
          {
            id: `${ITEM_PREFIX}8`,
            name: 'Bruschetta',
            description: 'Grilled bread with tomato, garlic, and basil.',
            pricePiastres: 3000,
          },
        ],
      },
      {
        id: `${CATEGORY_PREFIX}5`,
        name: 'Main Dishes',
        position: 1,
        items: [
          {
            id: `${ITEM_PREFIX}9`,
            name: 'Margherita Pizza',
            description: 'Tomato, mozzarella, and fresh basil on thin crust.',
            pricePiastres: 7500,
          },
          {
            id: `${ITEM_PREFIX}a`,
            name: 'Pasta al Cairo',
            description: 'Penne in slow-simmered tomato meat sauce.',
            pricePiastres: 6800,
          },
        ],
      },
      {
        id: `${CATEGORY_PREFIX}6`,
        name: 'Drinks',
        position: 2,
        items: [
          {
            id: `${ITEM_PREFIX}b`,
            name: 'Espresso',
            description: 'Double shot, roasted locally.',
            pricePiastres: 2500,
          },
          {
            id: `${ITEM_PREFIX}c`,
            name: 'Sparkling Water',
            description: 'Chilled 330ml bottle.',
            pricePiastres: 2000,
          },
        ],
      },
    ],
  },
];

async function seedCatalog(): Promise<void> {
  const db = createDb(config);
  try {
    let restaurantCount = 0;
    let itemCount = 0;

    for (const restaurant of SEED) {
      const now = db.fn.now();
      await db('restaurants')
        .insert({
          id: restaurant.id,
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          description: restaurant.description,
          is_active: true,
        })
        .onConflict('id')
        .merge({
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          description: restaurant.description,
          is_active: true,
          updated_at: now,
        });
      restaurantCount += 1;

      for (const category of restaurant.categories) {
        await db('menu_categories')
          .insert({
            id: category.id,
            restaurant_id: restaurant.id,
            name: category.name,
            position: category.position,
          })
          .onConflict('id')
          .merge({
            restaurant_id: restaurant.id,
            name: category.name,
            position: category.position,
            updated_at: now,
          });

        for (const item of category.items) {
          await db('menu_items')
            .insert({
              id: item.id,
              category_id: category.id,
              name: item.name,
              description: item.description,
              price_piastres: item.pricePiastres,
              is_available: item.isAvailable ?? true,
            })
            .onConflict('id')
            .merge({
              category_id: category.id,
              name: item.name,
              description: item.description,
              price_piastres: item.pricePiastres,
              is_available: item.isAvailable ?? true,
              updated_at: now,
            });
          itemCount += 1;
        }
      }
    }

    logger.info(
      { restaurants: restaurantCount, items: itemCount },
      'catalog_seeded',
    );
  } finally {
    await closeDb(db);
  }
}

await seedCatalog();
