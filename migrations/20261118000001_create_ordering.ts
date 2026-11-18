import type { Knex } from 'knex';

/** Ordering tables (T002) — constraints quoted from data-model.md. */
export async function up(knex: Knex): Promise<void> {
  // The server-side cart: lines only, no carts table (research D3). Prices are
  // NEVER stored here — always derived from menu_items at read time (D5).
  await knex.schema.createTable('cart_lines', (t) => {
    t.uuid('id').primary();
    t.uuid('user_id').notNullable();
    t.uuid('dish_id').notNullable();
    t.integer('quantity').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('cart_lines', (t) => {
    t.foreign('user_id')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    t.foreign('dish_id')
      .references('id')
      .inTable('menu_items')
      .onDelete('CASCADE');
    // Repeated adds become one line (FR-002)
    t.unique(['user_id', 'dish_id'], 'cart_lines_user_dish_unique');
  });
  // CHECK (quantity >= 1 AND quantity <= 99) — per-line clamp (FR-002)
  await knex.raw(
    'ALTER TABLE cart_lines ADD CONSTRAINT cart_lines_quantity_range CHECK (quantity >= 1 AND quantity <= 99)',
  );

  await knex.schema.createTable('orders', (t) => {
    t.uuid('id').primary();
    // Display-only human reference "ORD-XXXXXXXX" (research D6)
    t.string('reference', 32).notNullable();
    t.uuid('user_id').notNullable();
    t.uuid('restaurant_id').notNullable();
    // Snapshot at placement — survives menu/restaurant renames (SC-004)
    t.text('restaurant_name').notNullable();
    t.enu('status', ['placed'], {
      useNative: true,
      enumName: 'order_status',
    }).notNullable().defaultTo('placed');
    t.text('delivery_address').notNullable();
    t.string('delivery_phone', 32).notNullable();
    t.enu('payment_method', ['cash_on_delivery', 'card'], {
      useNative: true,
      enumName: 'payment_method',
    }).notNullable();
    t.enu('payment_state', ['pay_on_delivery', 'paid'], {
      useNative: true,
      enumName: 'payment_state',
    }).notNullable();
    // Stripe payment_intent id — UNIQUE when present (idempotent confirm, D7)
    t.string('payment_reference', 255).nullable();
    // Client Idempotency-Key — UNIQUE when present (idempotent placement, D7)
    t.uuid('idempotency_key').nullable();
    t.integer('total_piastres').notNullable();
    t.timestamp('placed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('orders', (t) => {
    t.foreign('user_id')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    // Restaurants are deactivated, never hard-deleted — default NO ACTION.
    t.foreign('restaurant_id')
      .references('id')
      .inTable('restaurants');
    t.unique(['reference'], 'orders_reference_unique');
    t.unique(['payment_reference'], 'orders_payment_reference_unique');
    t.unique(['idempotency_key'], 'orders_idempotency_key_unique');
  });
  // CHECK (total_piastres >= 0) — money as integer piastres (research D2)
  await knex.raw(
    'ALTER TABLE orders ADD CONSTRAINT orders_total_non_negative CHECK (total_piastres >= 0)',
  );
  // Order history: most recent first (FR-013) — DESC needs raw SQL
  await knex.raw('CREATE INDEX idx_orders_user_placed ON orders (user_id, placed_at DESC)');

  // Immutable snapshot lines — nothing updates them after placement (FR-010).
  await knex.schema.createTable('order_lines', (t) => {
    t.uuid('id').primary();
    t.uuid('order_id').notNullable();
    // Identity only — the display comes from the snapshot columns.
    t.uuid('dish_id').notNullable();
    t.text('dish_name').notNullable();
    t.integer('unit_piastres').notNullable();
    t.integer('quantity').notNullable();
    t.integer('line_total_piastres').notNullable();
  });
  await knex.schema.alterTable('order_lines', (t) => {
    t.foreign('order_id')
      .references('id')
      .inTable('orders')
      .onDelete('CASCADE');
    t.foreign('dish_id')
      .references('id')
      .inTable('menu_items');
  });
  // CHECKs — snapshot invariants (SC-004)
  await knex.raw(
    'ALTER TABLE order_lines ADD CONSTRAINT order_lines_unit_non_negative CHECK (unit_piastres >= 0)',
  );
  await knex.raw(
    'ALTER TABLE order_lines ADD CONSTRAINT order_lines_quantity_range CHECK (quantity >= 1 AND quantity <= 99)',
  );
  await knex.raw(
    'ALTER TABLE order_lines ADD CONSTRAINT order_lines_line_total_non_negative CHECK (line_total_piastres >= 0)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('order_lines');
  await knex.schema.dropTableIfExists('orders');
  await knex.schema.dropTableIfExists('cart_lines');
  await knex.raw('DROP TYPE IF EXISTS order_status');
  await knex.raw('DROP TYPE IF EXISTS payment_method');
  await knex.raw('DROP TYPE IF EXISTS payment_state');
}
