import type { Knex } from 'knex';

/** users table (T010) — constraints quoted from data-model.md */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary();
    t.string('name', 120).notNullable();
    t.string('email', 255).notNullable();
    t.text('password_hash').notNullable();
    t.enu('role', ['customer', 'admin'], {
      useNative: true,
      enumName: 'user_role',
    }).notNullable();
    t.timestamp('email_verified_at', { useTz: true }).nullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  // Case-insensitive unique email (race-safe per FR-003)
  await knex.raw('CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email))');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('users');
  await knex.raw('DROP TYPE IF EXISTS user_role');
}
