import type { Knex } from 'knex';

/** Catalog tables (T002) — constraints quoted from data-model.md. */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('restaurants', (t) => {
    t.uuid('id').primary();
    t.text('name').notNullable();
    t.text('cuisine').notNullable();
    t.text('description').notNullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  // UNIQUE(name): dedupe + exact lookup
  await knex.schema.alterTable('restaurants', (t) => {
    t.unique(['name'], 'restaurants_name_unique');
  });
  // Every browsing query filters on it
  await knex.schema.alterTable('restaurants', (t) => {
    t.index(['is_active'], 'idx_restaurants_active');
  });

  await knex.schema.createTable('menu_categories', (t) => {
    t.uuid('id').primary();
    t.uuid('restaurant_id').notNullable();
    t.text('name').notNullable();
    t.integer('position').notNullable().defaultTo(0);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('menu_categories', (t) => {
    t.foreign('restaurant_id')
      .references('id')
      .inTable('restaurants')
      .onDelete('CASCADE');
    t.unique(['restaurant_id', 'name'], 'menu_categories_restaurant_name_unique');
    t.index(['restaurant_id'], 'idx_menu_categories_restaurant');
  });

  await knex.schema.createTable('menu_items', (t) => {
    t.uuid('id').primary();
    t.uuid('category_id').notNullable();
    t.text('name').notNullable();
    t.text('description').notNullable();
    t.integer('price_piastres').notNullable();
    t.boolean('is_available').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('menu_items', (t) => {
    t.foreign('category_id')
      .references('id')
      .inTable('menu_categories')
      .onDelete('CASCADE');
    t.index(['category_id'], 'idx_menu_items_category');
  });
  // CHECK (price_piastres >= 0) — prices are integer piastres (research R4)
  await knex.raw(
    'ALTER TABLE menu_items ADD CONSTRAINT menu_items_price_non_negative CHECK (price_piastres >= 0)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('menu_items');
  await knex.schema.dropTableIfExists('menu_categories');
  await knex.schema.dropTableIfExists('restaurants');
}
