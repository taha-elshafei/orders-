import type { Knex } from 'knex';

/**
 * Adds an attempt counter to emailed one-time codes. Links were unguessable,
 * so tries did not matter; a 6-digit code must stop after a few wrong guesses.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('auth_tokens', (t) => {
    t.integer('attempts').notNullable().defaultTo(0);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('auth_tokens', (t) => {
    t.dropColumn('attempts');
  });
}
