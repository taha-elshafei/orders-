import type { Knex } from 'knex';

/**
 * sessions table (T011) — one row per issued refresh-token generation.
 * Rotation creates a NEW row with the same family_id and revokes the previous
 * row with revoked_reason='rotated'; presenting an already-rotated token again
 * is detectable and triggers family-wide revocation (FR-010, FR-011).
 * revoked_reason: 'rotated' | 'password_reset' | 'reuse' | null (active).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('sessions', (t) => {
    t.uuid('id').primary();
    t.uuid('user_id')
      .notNullable()
      .references('id')
      .inTable('users')
      .onDelete('RESTRICT')
      .index();
    t.uuid('family_id').notNullable().index();
    t.text('refresh_token_hash').notNullable().unique();
    t.text('revoked_reason').nullable();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('revoked_at', { useTz: true }).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_used_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('sessions');
}
