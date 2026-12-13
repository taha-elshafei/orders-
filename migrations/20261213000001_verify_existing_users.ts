import type { Knex } from 'knex';

/**
 * Registration no longer requires email verification (accounts are verified
 * on creation). Existing pending accounts must become usable too, otherwise
 * they can never sign in.
 */
export async function up(knex: Knex): Promise<void> {
  await knex('users')
    .whereNull('email_verified_at')
    .update({ email_verified_at: knex.fn.now(), updated_at: knex.fn.now() });
}

export function down(): Promise<void> {
  // Irreversible: the previous pending/verified split is not recoverable.
  return Promise.resolve();
}
