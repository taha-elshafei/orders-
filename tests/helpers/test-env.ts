/**
 * Shared test infrastructure (US1+). Builds an isolated test config (orders_test
 * database), runs migrations fresh, and truncates tables between cases —
 * real PostgreSQL, never a fake (Principle VII).
 */
import 'dotenv/config';
import type { AppConfig } from '../../src/lib/config/config.js';
import { createConfig } from '../../src/lib/config/config.js';
import { closeDb, createDb, runMigrations, type Db } from '../../src/lib/db/db.js';

export function buildTestConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): AppConfig {
  return createConfig({
    ...process.env,
    NODE_ENV: 'test',
    DB_NAME: 'orders_test',
    DB_TEST_NAME: 'orders_test',
    JWT_SECRET: process.env.JWT_SECRET ?? 'test-secret-at-least-16-chars-long',
    ACCESS_TOKEN_TTL: '15m',
    REFRESH_TOKEN_TTL: '7d',
    AUTH_CODE_TTL: '10m',
    AUTH_CODE_MAX_ATTEMPTS: '5',
    PASSWORD_MIN_LENGTH: '8',
    MAIL_TRANSPORT: 'console',
    ...overrides,
  });
}

export async function createTestDb(config: AppConfig): Promise<Db> {
  const db = createDb(config);
  await runMigrations(db);
  return db;
}

/** Cleans all tables between test cases (sessions/auth_tokens cascade from users). */
export async function truncateAll(db: Db): Promise<void> {
  await db.raw('TRUNCATE users CASCADE');
}

export { closeDb };
