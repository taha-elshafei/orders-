import type { Knex } from 'knex';

/**
 * Catalog photos: optional web-relative image paths (served from the web
 * app's /images folder). Nullable — restaurants/dishes without a photo keep
 * their illustrated placeholder in the UI.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('restaurants', (t) => {
    t.text('image_url').nullable();
  });
  await knex.schema.alterTable('menu_items', (t) => {
    t.text('image_url').nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('menu_items', (t) => {
    t.dropColumn('image_url');
  });
  await knex.schema.alterTable('restaurants', (t) => {
    t.dropColumn('image_url');
  });
}
