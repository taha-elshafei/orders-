/**
 * Catalog seed (T003) — the starting restaurants with full menus and photo
 * paths, upserted by fixed UUIDs so re-running is always safe (research R3).
 * Content is English, prices are integer piastres (research R4). Run via
 * `npm run seed:catalog` (package.json T001). Schema ownership stays with
 * migrations — this script only inserts/updates rows. Images are web-relative
 * paths served by the web app from its /images folder.
 */
import { config } from '../src/lib/config/config.js';
import { closeDb, createDb } from '../src/lib/db/db.js';
import { logger } from '../src/lib/logger/logger.js';

/* Fixed UUIDs (version 4 shape) — upsert keys for idempotency. */
const RESTAURANT_EGYPTIAN = '11111111-1111-4111-8111-111111111111';
const RESTAURANT_ITALIAN = '22222222-2222-4222-8222-222222222222';
const RESTAURANT_BURGER = '33333333-3333-4333-8333-333333333333';
const RESTAURANT_SUSHI = '44444444-4444-4444-8444-444444444444';
const RESTAURANT_SHAWARMA = '55555555-5555-4555-8555-555555555555';
const RESTAURANT_BAKERY = '66666666-6666-4666-8666-666666666666';

const CATEGORY_PREFIX = 'aaaaaaaa-0000-4000-8000-00000000000';
const NEW_CATEGORY_PREFIX = 'dddddddd-0000-4000-8000-00000000000';
const ITEM_PREFIX = 'bbbbbbbb-0000-4000-8000-00000000000';
const NEW_ITEM_PREFIX = 'cccccccc-0000-4000-8000-00000000000';
const BAKERY_ITEM_PREFIX = 'eeeeeeee-0000-4000-8000-00000000000';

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
  imageUrl?: string;
  isAvailable?: boolean;
};

type SeedRestaurant = {
  id: string;
  name: string;
  cuisine: string;
  description: string;
  imageUrl?: string;
  categories: SeedCategory[];
};

const SEED: SeedRestaurant[] = [
  {
    id: RESTAURANT_EGYPTIAN,
    name: 'El Shafei Kitchen',
    cuisine: 'Egyptian',
    description: 'Homestyle Egyptian plates from local kitchens.',
    imageUrl: '/images/restaurants/el-shafei-kitchen.jpg',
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
            imageUrl: '/images/dishes/lentil-soup.jpg',
          },
          {
            id: `${ITEM_PREFIX}2`,
            name: 'Baladi Salad',
            description: 'Tomato, cucumber, onion, and lemon dressing.',
            pricePiastres: 3500,
            imageUrl: '/images/dishes/baladi-salad.jpg',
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
            imageUrl: '/images/dishes/koshary.jpg',
          },
          {
            id: `${ITEM_PREFIX}4`,
            name: 'Grilled Kofta',
            description: 'Minced meat skewers with tahini and baladi bread.',
            pricePiastres: 9500,
            imageUrl: '/images/dishes/grilled-kofta.jpg',
          },
          {
            id: `${ITEM_PREFIX}5`,
            name: 'Stuffed Vine Leaves',
            description: 'Vine leaves rolled with herbed rice.',
            pricePiastres: 4800,
            imageUrl: '/images/dishes/stuffed-vine-leaves.jpg',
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
            imageUrl: '/images/dishes/hibiscus-tea.jpg',
          },
          {
            id: `${ITEM_PREFIX}7`,
            name: 'Fresh Lemon Juice',
            description: 'Squeezed to order, served with mint.',
            pricePiastres: 1800,
            imageUrl: '/images/dishes/fresh-lemon-juice.jpg',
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
    imageUrl: '/images/restaurants/trattoria-cairo.jpg',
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
            imageUrl: '/images/dishes/bruschetta.jpg',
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
            imageUrl: '/images/dishes/margherita-pizza.jpg',
          },
          {
            id: `${ITEM_PREFIX}a`,
            name: 'Pasta al Cairo',
            description: 'Penne in slow-simmered tomato meat sauce.',
            pricePiastres: 6800,
            imageUrl: '/images/dishes/pasta-al-cairo.jpg',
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
            imageUrl: '/images/dishes/espresso.jpg',
          },
          {
            id: `${ITEM_PREFIX}c`,
            name: 'Sparkling Water',
            description: 'Chilled 330ml bottle.',
            pricePiastres: 2000,
            imageUrl: '/images/dishes/sparkling-water.jpg',
          },
        ],
      },
    ],
  },
  {
    id: RESTAURANT_BURGER,
    name: 'Burger House',
    cuisine: 'American',
    description: 'Flame-grilled burgers, crispy fries, and thick shakes.',
    imageUrl: '/images/restaurants/burger-house.jpg',
    categories: [
      {
        id: `${NEW_CATEGORY_PREFIX}1`,
        name: 'Burgers',
        position: 0,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}1`,
            name: 'Classic Cheeseburger',
            description: 'Beef patty, cheddar, lettuce, and house sauce.',
            pricePiastres: 8500,
            imageUrl: '/images/dishes/classic-cheeseburger.jpg',
          },
          {
            id: `${NEW_ITEM_PREFIX}2`,
            name: 'Crispy Chicken Burger',
            description: 'Buttermilk-fried chicken with slaw and pickles.',
            pricePiastres: 8000,
            imageUrl: '/images/dishes/crispy-chicken-burger.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}2`,
        name: 'Sides',
        position: 1,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}3`,
            name: 'Loaded Fries',
            description: 'Fries topped with cheese sauce, bacon, and herbs.',
            pricePiastres: 4500,
            imageUrl: '/images/dishes/loaded-fries.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}3`,
        name: 'Shakes',
        position: 2,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}4`,
            name: 'Chocolate Milkshake',
            description: 'Thick chocolate shake with whipped cream.',
            pricePiastres: 3500,
            imageUrl: '/images/dishes/chocolate-milkshake.jpg',
          },
        ],
      },
    ],
  },
  {
    id: RESTAURANT_SUSHI,
    name: 'Sushi Tokyo',
    cuisine: 'Japanese',
    description: 'Fresh nigiri, rolls, and warming bowls.',
    imageUrl: '/images/restaurants/sushi-tokyo.jpg',
    categories: [
      {
        id: `${NEW_CATEGORY_PREFIX}4`,
        name: 'Nigiri',
        position: 0,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}5`,
            name: 'Salmon Nigiri',
            description: 'Two pieces of salmon over seasoned rice.',
            pricePiastres: 9000,
            imageUrl: '/images/dishes/salmon-nigiri.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}5`,
        name: 'Rolls',
        position: 1,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}6`,
            name: 'California Roll',
            description: 'Crab, avocado, and cucumber with sesame.',
            pricePiastres: 7500,
            imageUrl: '/images/dishes/california-roll.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}6`,
        name: 'Soups & Tea',
        position: 2,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}7`,
            name: 'Miso Soup',
            description: 'Soy broth with tofu, seaweed, and scallions.',
            pricePiastres: 2500,
            imageUrl: '/images/dishes/miso-soup.jpg',
          },
          {
            id: `${NEW_ITEM_PREFIX}8`,
            name: 'Green Tea',
            description: 'Hot Japanese green tea, refilled on request.',
            pricePiastres: 1500,
            imageUrl: '/images/dishes/green-tea.jpg',
          },
        ],
      },
    ],
  },
  {
    id: RESTAURANT_SHAWARMA,
    name: 'Shawarma Corner',
    cuisine: 'Middle Eastern',
    description: 'Spit-roasted shawarma wraps and generous plates.',
    imageUrl: '/images/restaurants/shawarma-corner.jpg',
    categories: [
      {
        id: `${NEW_CATEGORY_PREFIX}7`,
        name: 'Wraps',
        position: 0,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}9`,
            name: 'Chicken Shawarma Wrap',
            description: 'Marinated chicken, garlic sauce, and pickles.',
            pricePiastres: 5000,
            imageUrl: '/images/dishes/chicken-shawarma-wrap.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}8`,
        name: 'Plates',
        position: 1,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}a`,
            name: 'Beef Shawarma Plate',
            description: 'Sliced beef shawarma with rice and salad.',
            pricePiastres: 9500,
            imageUrl: '/images/dishes/beef-shawarma-plate.jpg',
          },
          {
            id: `${NEW_ITEM_PREFIX}b`,
            name: 'Hummus with Pita',
            description: 'Creamy hummus, olive oil, and warm pita.',
            pricePiastres: 3000,
            imageUrl: '/images/dishes/hummus-with-pita.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}9`,
        name: 'Drinks',
        position: 2,
        items: [
          {
            id: `${NEW_ITEM_PREFIX}c`,
            name: 'Mint Lemonade',
            description: 'Fresh lemon blended with mint and ice.',
            pricePiastres: 2000,
            imageUrl: '/images/dishes/mint-lemonade.jpg',
          },
        ],
      },
    ],
  },
  {
    id: RESTAURANT_BAKERY,
    name: 'Sweet Tooth Bakery',
    cuisine: 'Bakery',
    description: 'Cakes, pastries, and coffee baked fresh daily.',
    imageUrl: '/images/restaurants/sweet-tooth-bakery.jpg',
    categories: [
      {
        id: `${NEW_CATEGORY_PREFIX}a`,
        name: 'Bakes',
        position: 0,
        items: [
          {
            id: `${BAKERY_ITEM_PREFIX}1`,
            name: 'Chocolate Brownie',
            description: 'Fudgy brownie with a dark chocolate glaze.',
            pricePiastres: 3500,
            imageUrl: '/images/dishes/chocolate-brownie.jpg',
          },
          {
            id: `${BAKERY_ITEM_PREFIX}2`,
            name: 'Cheesecake Slice',
            description: 'Baked cheesecake with berries.',
            pricePiastres: 4500,
            imageUrl: '/images/dishes/cheesecake-slice.jpg',
          },
          {
            id: `${BAKERY_ITEM_PREFIX}3`,
            name: 'Croissant',
            description: 'Buttery, flaky, baked this morning.',
            pricePiastres: 2500,
            imageUrl: '/images/dishes/croissant.jpg',
          },
        ],
      },
      {
        id: `${NEW_CATEGORY_PREFIX}b`,
        name: 'Coffee',
        position: 1,
        items: [
          {
            id: `${BAKERY_ITEM_PREFIX}4`,
            name: 'Iced Latte',
            description: 'Double espresso over milk and ice.',
            pricePiastres: 2800,
            imageUrl: '/images/dishes/iced-latte.jpg',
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
          image_url: restaurant.imageUrl ?? null,
          is_active: true,
        })
        .onConflict('id')
        .merge({
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          description: restaurant.description,
          image_url: restaurant.imageUrl ?? null,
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
              image_url: item.imageUrl ?? null,
              is_available: item.isAvailable ?? true,
            })
            .onConflict('id')
            .merge({
              category_id: category.id,
              name: item.name,
              description: item.description,
              price_piastres: item.pricePiastres,
              image_url: item.imageUrl ?? null,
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
