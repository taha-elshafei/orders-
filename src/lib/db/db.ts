/**
 * Knex database layer (T009). A single connection factory driven by the typed
 * config; migrations live in `migrations/` and are versioned in git (Principle IV).
 */
import knex, { type Knex } from 'knex';
import type { AppConfig } from '../config/config.js';

export type Db = Knex;

export function createDb(config: AppConfig): Db {
  return knex({
    client: config.db.client,
    connection: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.name,
      // TLS for managed providers (Aiven requires it). Certificates from those
      // providers are not in Node's trust store, so verification is skipped —
      // the connection is still encrypted.
      ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
    },
    // min:1 keeps a warm connection so the first request after an idle gap
    // does not pay a fresh TLS handshake to the managed provider; the longer
    // idle timeout keeps it open through quiet periods.
    pool: { min: 1, max: 10, idleTimeoutMillis: 60_000 },
    migrations: {
      directory: 'migrations',
      extension: 'ts',
      disableTransactions: false,
    },
  });
}

/** Applies all pending migrations (fresh-database check in CI, Principle VII). */
export async function runMigrations(db: Db): Promise<void> {
  await db.migrate.latest({ directory: 'migrations' });
}

/** Liveness probe for the database (used by /api/health). */
export async function pingDb(db: Db): Promise<void> {
  await db.raw('select 1');
}

/** Gracefully closes all pool connections. */
export async function closeDb(db: Db): Promise<void> {
  await db.destroy();
}
