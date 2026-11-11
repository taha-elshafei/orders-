import type { Knex } from 'knex';

/** auth_tokens table (T012) — single-use, time-limited verification/reset tokens. */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('auth_tokens', (t) => {
    t.uuid('id').primary();
    t.uuid('user_id')
      .notNullable()
      .references('id')
      .inTable('users')
      .onDelete('RESTRICT')
      .index();
    t.enu('purpose', ['email_verification', 'password_reset'], {
      useNative: true,
      enumName: 'auth_token_purpose',
    }).notNullable();
    t.text('token_hash').notNullable().unique();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('used_at', { useTz: true }).nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('auth_tokens');
  await knex.raw('DROP TYPE IF EXISTS auth_token_purpose');
}
